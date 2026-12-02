"""Decompose round-level mispricing into its parts, session by session.

For each cell, seed and round (inputs: <grid>_rounds.csv and <grid>_periods.csv):

  model_gap   mean_t (FVtilde_t - FV_t) / FV_t        the agents' model value against the reference value
                                                       (zero for the four deterministic assets)
  pred_gap    mean_t (Vhat_t - FV_t) / FV_t           belief predicted by the inertia recursion run on the
                                                       model value with the self-weights of the round
  belief_gap  mean_t (Vbar_t - FV_t) / FV_t           logged mean posterior across agents
  price_gap   mean_t (VWAP_t - FV_t) / FV_t           volume-weighted mean trade price, periods with trades
  p_minus_b   mean_t (VWAP_t - Vbar_t) / FV_t         price minus mean belief
  tick        the platform's measure (signedPct)
  tick_resid  tick - price_gap                        tick weighting and stale prices

Group detail for mixed rounds: belief gaps of novices and veterans, and the position of the price
between the two group means, lambda_t = (VWAP_t - low_t) / (high_t - low_t), averaged over periods
in which the two group means differ by more than 0.5 cent (1 = at the more optimistic group).

All gaps are in per cent. Output: one row per cell, seed and round.

Usage: python decompose.py <rounds_csv> <periods_csv> <out_csv>
"""
import sys

import numpy as np
import pandas as pd


def recursion(fvt, n0, n1, w0, w1):
    """Expected mean belief path for n0 novices (w0) and n1 veterans (w1) pricing model value fvt."""
    n = n0 + n1
    T = len(fvt)
    va = np.empty(T)
    vb = np.empty(T)
    va[0] = vb[0] = fvt[0]
    for t in range(1, T):
        if n > 1:
            others_a = ((n0 - 1) * va[t - 1] + n1 * vb[t - 1]) / (n - 1) if n0 > 0 else fvt[t]
            others_b = (n0 * va[t - 1] + (n1 - 1) * vb[t - 1]) / (n - 1) if n1 > 0 else fvt[t]
        else:
            others_a = others_b = fvt[t]
        va[t] = w0 * fvt[t] + (1 - w0) * others_a
        vb[t] = w1 * fvt[t] + (1 - w1) * others_b
    mean = (n0 * va + n1 * vb) / n
    return va, vb, mean


def main():
    rounds_csv, periods_csv, out = sys.argv[1], sys.argv[2], sys.argv[3]
    r = pd.read_csv(rounds_csv)
    p = pd.read_csv(periods_csv)
    key = ["cell", "seed", "round"]
    rmap = r.set_index(key)
    rows = []
    for k, g in p.groupby(key, sort=False):
        g = g.sort_values("period")
        fv = g["fv"].to_numpy(float)
        fvt = g["fvTilde"].to_numpy(float)
        vwap = g["vwap"].to_numpy(float)
        nn = g["nNoviceAgentTicks"].fillna(0).to_numpy(float)
        nv = g["nVetAgentTicks"].fillna(0).to_numpy(float)
        pn = g["postMeanNovice"].to_numpy(float)
        pv = g["postMeanVet"].to_numpy(float)
        tot = nn + nv
        with np.errstate(invalid="ignore", divide="ignore"):
            vbar = (np.nan_to_num(pn) * nn + np.nan_to_num(pv) * nv) / tot
        rr = rmap.loc[k]
        N = int(rr["N"])
        share_nov = float(rr["shareNovice"])
        n0 = int(round(share_nov * N))
        n1 = N - n0
        w0 = float(rr["novOmega"]) if n0 > 0 and pd.notna(rr["novOmega"]) else np.nan
        w1 = float(rr["vetOmega"]) if n1 > 0 and pd.notna(rr["vetOmega"]) else np.nan
        if n0 == 0:
            w0 = w1
        if n1 == 0:
            w1 = w0
        # ---- weights for the prediction (kept apart from the bookkeeping of the round) ----
        p_n0, p_n1, p_w0, p_w1 = n0, n1, w0, w1
        pred_note = ""
        # Two groups of experienced traders with different experience (the round after the mixed round
        # in the R = 8, r = 7 rows): vetOmega is their mean, and a recursion on the mean weight is not
        # the recursion of the two groups. Rebuild the two weights from the coded schedule and check
        # that their mean is the logged one; otherwise keep the mean weight and say so.
        kmin, kmax = rr.get("vetKmin"), rr.get("vetKmax")
        if n0 == 0 and pd.notna(kmin) and pd.notna(kmax) and kmax > kmin:
            n_low = int(round(float(rr["srr"]) * N))
            w_low = float(rr["omega0"]) + 0.1 * min(3.0, float(kmin))
            w_high = float(rr["omega0"]) + 0.1 * min(3.0, float(kmax))
            coded = str(rr.get("omegaSchedule", "asCoded")) == "asCoded" and pd.isna(rr.get("omegaFixed", np.nan))
            if coded and 0 < n_low < N and abs((n_low * w_low + (N - n_low) * w_high) / N - w1) < 1e-6:
                p_n0, p_n1, p_w0, p_w1 = n_low, N - n_low, w_low, w_high
                pred_note = "two experienced groups"
            else:
                pred_note = "mean weight of unequal experienced groups"
        # Without messages a trader's posterior is its own prior: no inertia, whatever the self-weight.
        if str(rr.get("communication", True)).lower() == "false":
            p_w0 = p_w1 = 1.0
            pred_note = "no messages"
        va, vb, vhat = recursion(fvt, p_n0, p_n1, p_w0, p_w1)
        ok = fv > 0
        traded = ok & np.isfinite(vwap)
        has_b = ok & np.isfinite(vbar)
        both = traded & has_b

        def m(x, mask):
            return 100.0 * float(np.mean(x[mask] / fv[mask])) if mask.any() else np.nan

        row = dict(zip(key, k))
        row.update({
            "asset": g["asset"].iloc[0],
            "n_novice": n0, "n_veteran": n1, "w_novice": w0 if n0 > 0 else np.nan, "w_veteran": w1 if n1 > 0 else np.nan,
            "model_gap": m(fvt - fv, ok),
            "pred_gap": m(vhat - fv, ok),
            "pred_gap_novice": m(va - fv, ok) if (n0 > 0 and not pred_note.startswith("two")) else np.nan,
            "pred_gap_veteran": m(vb - fv, ok) if (n1 > 0 and not pred_note.startswith("two")) else np.nan,
            "pred_note": pred_note,
            "belief_gap": m(vbar - fv, has_b),
            "belief_gap_novice": m(pn - fv, ok & np.isfinite(pn)) if n0 > 0 else np.nan,
            "belief_gap_veteran": m(pv - fv, ok & np.isfinite(pv)) if n1 > 0 else np.nan,
            "price_gap": m(vwap - fv, traded),
            "p_minus_b": m(vwap - vbar, both),
            # The same belief gap over the periods that have a transaction price, so that
            # price_gap = belief_gap_traded + p_minus_b holds exactly when some periods have no trade.
            "belief_gap_traded": m(vbar - fv, both),
            "tick": 100.0 * float(rr["signedPct"]) if pd.notna(rr["signedPct"]) else np.nan,
            "RD": 100.0 * float(rr["RD"]) if pd.notna(rr["RD"]) else np.nan,
            "periods_traded": int(traded.sum()),
            "periods_total": int(ok.sum()),
        })
        row["tick_resid"] = row["tick"] - row["price_gap"] if np.isfinite(row["tick"]) and np.isfinite(row["price_gap"]) else np.nan
        if n0 > 0 and n1 > 0:
            lo = np.minimum(pn, pv)
            hi = np.maximum(pn, pv)
            sep = traded & np.isfinite(lo) & np.isfinite(hi) & ((hi - lo) > 0.5)
            row["price_position"] = float(np.mean((vwap[sep] - lo[sep]) / (hi[sep] - lo[sep]))) if sep.any() else np.nan
            row["periods_separated"] = int(sep.sum())
            nov_high = sep & (pn > pv)
            row["share_periods_novice_higher"] = float(nov_high.sum() / sep.sum()) if sep.any() else np.nan
        rows.append(row)
    d = pd.DataFrame(rows)
    d.to_csv(out, index=False, float_format="%.6g")
    print(f"{out}: {len(d)} session-rounds from {d['cell'].nunique()} cells")


if __name__ == "__main__":
    main()
