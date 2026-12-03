"""The falling and rising regimes of Stoeckl, Huber and Kirchler (2015) in currency units, and the
self-weight that the belief recursion of the paper needs to match them.

Inputs, all typed in from the sources named in paper_v8/notes/lit_check_partB.md and
lit_check_partE_designs.md:
  - relative deviation by regime and by market (corrected Tables 2 and 5 of the corrigendum,
    Experimental Economics 18(4): 756-759), in per cent of the mean fundamental value of the market;
  - the fundamental-value paths as plotted in Figure 1 of the article: 45 in period 1 in all three
    regimes, falling by 3 per period to 3 (regime 1), constant (regime 2), rising by 3 to 87 (regime 3),
    fifteen periods. The paths were read from the figure; the text of the article was not seen.

RD x mean FV is the mean over periods of (mean price - FV) in Taler.

The recursion (Proposition 1 of the paper): D_1 = 0 and D_t = g (1 - w) / w [1 - (1 - w)^(t-1)] for a
value that changes by -g per period and a self-weight w. The script solves for the w whose mean gap
over the fifteen periods equals the falling regime's, and then states what that w implies for the
rising regime (out of the sample used to fit) and for the flat one.

Post hoc: written on 3 December 2026, after the results of the paper and of the published study were
known. No simulation and no model call.

Usage: python -s analysis/human_lag.py <out_csv>
"""
import sys

import numpy as np
import pandas as pd

T, G, FV1 = 15, 3.0, 45.0
PATH = {"falling": FV1 - G * np.arange(T), "flat": np.full(T, FV1), "rising": FV1 + G * np.arange(T)}
RD = {"falling": 39.9, "flat": 1.3, "rising": -15.2}                      # corrected Table 2
RD_MARKETS = {"falling": [16.7, 44.4, 54.5, 1.2, 62.9, 59.4],             # corrected Table 5
              "flat": [0.0, 0.6, 0.2, 5.9, 0.5, 0.7],
              "rising": [-5.6, -15.2, -0.6, -22.3, -28.0, -19.2]}
# market 4 of regime 1 ended after period 11 and market 2 of regime 2 after period 12 (footnote of the article)
SHORT = {("falling", 3): 11, ("flat", 1): 12}


def mean_gap(w, g, T):
    t = np.arange(1, T + 1)
    return float(np.mean(g * (1 - w) / w * (1 - (1 - w) ** (t - 1))))


def solve_w(target, g, T):
    lo, hi = 1e-4, 0.9999
    for _ in range(200):
        mid = (lo + hi) / 2
        if mean_gap(mid, g, T) > target:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def main():
    rows = []
    for k in ("falling", "flat", "rising"):
        m = PATH[k].mean()
        cur = RD[k] / 100 * m
        per_market = []
        for i, r in enumerate(RD_MARKETS[k]):
            n = SHORT.get((k, i), T)
            per_market.append(r / 100 * PATH[k][:n].mean())
        pm = np.array(per_market)
        rows.append(dict(regime=k, mean_fv=m, rd_pct=RD[k], gap_taler=cur, gap_in_periods_of_change=(cur / G if k != "flat" else np.nan),
                         gap_taler_mean_of_markets=pm.mean(), gap_taler_sd_of_markets=pm.std(ddof=1),
                         gap_taler_min=pm.min(), gap_taler_max=pm.max(), markets=len(pm)))
    d = pd.DataFrame(rows)
    fall = d.loc[d.regime == "falling", "gap_taler"].iloc[0]
    rise = d.loc[d.regime == "rising", "gap_taler"].iloc[0]
    w = solve_w(fall, G, T)
    pred_rise_taler = -mean_gap(w, G, T)
    pred_rise_rd = 100 * pred_rise_taler / PATH["rising"].mean()
    w_rise = solve_w(-rise, G, T)
    d["self_weight_fitted_on_falling"] = w
    d["predicted_gap_taler"] = [fall, 0.0, pred_rise_taler]
    d["predicted_rd_pct"] = [RD["falling"], 0.0, pred_rise_rd]
    d.to_csv(sys.argv[1], index=False, float_format="%.4f")
    pd.set_option("display.width", 220)
    print(d.round(3).to_string(index=False))
    print(f"self-weight that matches the falling regime: {w:.3f}; long-run lag (1-w)/w = {(1 - w) / w:.2f} periods of change, {G * (1 - w) / w:.1f} Taler")
    print(f"implied rising regime: {pred_rise_taler:.2f} Taler, RD {pred_rise_rd:.1f} per cent (observed {rise:.2f} Taler, RD {RD['rising']})")
    print(f"self-weight that matches the rising regime alone: {w_rise:.3f}")
    L, W = (fall - rise) / 2, (fall + rise) / 2
    print(f"two-part accounting in Taler: L = {L:.2f}, W = {W:.2f}; flat regime {d.loc[d.regime == 'flat', 'gap_taler'].iloc[0]:.2f}")
    print(f"the same accounting on RD: L = {(RD['falling'] - RD['rising']) / 2:.2f}, W = {(RD['falling'] + RD['rising']) / 2:.2f} (misleading: the two regimes are divided by different mean values, {PATH['falling'].mean():.0f} and {PATH['rising'].mean():.0f})")
    # gap by period under the fitted weight, for comparison with Figure 1 of the article
    t = np.arange(1, T + 1)
    print("recursion gap by period at the fitted weight:", np.round(G * (1 - w) / w * (1 - (1 - w) ** (t - 1)), 1).tolist())


if __name__ == "__main__":
    main()
