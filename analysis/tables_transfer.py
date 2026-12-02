"""Tables on cross-asset training from grids G2 (coded rule) and G4a (weight set by hand).

  tab_transfer.tex       6 x 6 matrix of mixed-round mispricing with the transfer weight of each pair,
                         and a test of equality among training assets that share a weight
  tab_weight.tex         mixed-round mispricing of each test asset as a function of the weight (G4a)
  compare_v7_table4.csv  version-7 Table 4 beside the new session distributions

Usage: python tables_transfer.py <g2_rounds_csv> <g4a_rounds_csv or -> <v7_tables_csv> <out_tex_dir> <out_dir_csv> [<g4b_rounds_csv>]

<g4b_rounds_csv> holds the same-asset sessions with the weight set by hand; when given, tab_weight.tex has
a second line per test asset and transfer_weight_response.csv the paired difference own minus others.
"""
import sys

import numpy as np
import pandas as pd

from common import ASSETS, LABEL, SHORT, V7_BLOCK, f2, load_rounds, mean_ci, write

V7_NAME = {v: k for k, v in V7_BLOCK.items()}


def main():
    g2_csv, g4a_csv, v7_csv, tex_dir, csv_dir = sys.argv[1:6]
    g4b_csv = sys.argv[6] if len(sys.argv) > 6 else None
    d = load_rounds(g2_csv)
    m = d[d["round"] == 4]

    # ---------- 6 x 6 matrix ----------
    stats = {}
    for (pre, post), g in m.groupby(["preAsset", "postAsset"]):
        s = mean_ci(g["signedPct"])
        s["weight"] = float(g["transferWeightApplied"].dropna().iloc[0]) if g["transferWeightApplied"].notna().any() else np.nan
        s["rd"] = mean_ci(g["RD"])["mean"]
        s["median"] = float(np.median(g["signedPct"].dropna()))
        stats[(pre, post)] = s
    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{Mixed-round mispricing by training asset and test asset under the coded transfer rule (tick measure, per cent)}\label{tab:transfer}",
         r"\footnotesize", r"\begin{tabular}{@{}l" + "r" * 6 + "@{}}", r"\toprule",
         r" & \multicolumn{6}{c}{Test asset (mixed round)} \\", r"\cmidrule(l){2-7}",
         "Training asset & " + " & ".join(LABEL[a] for a in ASSETS) + r" \\", r"\midrule"]
    for pre in ASSETS:
        vals, wts = [], []
        for post in ASSETS:
            s = stats.get((pre, post))
            if s is None:
                vals.append("--")
                wts.append("")
                continue
            big = post in ("randomWalk", "jumpCrash")
            vals.append(f2(s["mean"], 1 if big else 2))
            wts.append(r"{\tiny $|\rho|=" + f"{s['weight']:.2f}" + "$}")
        L.append(f"{LABEL[pre]} & " + " & ".join(vals) + r" \\*")
        L.append(" & " + " & ".join(wts) + r" \\")
    se = {post: np.nanmax([stats[(pre, post)]["se"] for pre in ASSETS if (pre, post) in stats]) for post in ASSETS}
    L.append(r"\midrule")
    L.append("Largest s.e.\\ in column & " + " & ".join(f2(se[a], 2) for a in ASSETS) + r" \\")
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Means over 200 sessions per pair at the baseline. Traders are trained for three rounds on the row asset; before round 4 half of them are replaced by new traders and the market switches to the column asset. "
          r"$|\rho|$ is the transfer weight of equation~\eqref{eq:kernel} that the platform applies to the stayers. Source: \texttt{g2\_table4\_rounds.csv}.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_transfer.tex", L)

    # ---------- equality among training assets with the same weight ----------
    rows = []
    pairs = []
    for post in ASSETS:
        groups = {}
        for pre in ASSETS:
            s = stats.get((pre, post))
            if s is None:
                continue
            groups.setdefault(round(s["weight"], 3), []).append(pre)
        for w, pres in sorted(groups.items()):
            means = [stats[(p, post)]["mean"] for p in pres]
            ses = [stats[(p, post)]["se"] for p in pres]
            spread = max(means) - min(means)
            # Largest pairwise |difference| in units of its standard error. Every cell uses seeds 1 to 200, so the
            # sessions of two cells are paired by seed; the paired standard error is the right one (for the two
            # stochastic test assets the realised value path depends on the seed alone and the pairing matters a lot).
            wide = m[m["postAsset"] == post].pivot(index="seed", columns="preAsset", values="signedPct")
            z = z_ind = 0.0
            for i in range(len(pres)):
                for j in range(i + 1, len(pres)):
                    den = np.hypot(ses[i], ses[j])
                    if den > 0:
                        z_ind = max(z_ind, abs(means[i] - means[j]) / den)
                    dd = (wide[pres[i]] - wide[pres[j]]).dropna()
                    sp = dd.std(ddof=1) / np.sqrt(len(dd))
                    zp = abs(dd.mean()) / sp if sp > 0 else 0.0
                    z = max(z, zp)
                    pairs.append(dict(test_asset=post, weight=w, a=SHORT[pres[i]], b=SHORT[pres[j]], diff=float(dd.mean()),
                                      se_paired=float(sp), z_paired=float(dd.mean() / sp) if sp > 0 else np.nan,
                                      z_independent=float((means[i] - means[j]) / den) if den > 0 else np.nan,
                                      corr_by_seed=float(wide[pres[i]].corr(wide[pres[j]]))))
            rows.append(dict(test_asset=post, weight=w, training_assets="+".join(SHORT[p] for p in pres), n_assets=len(pres),
                             mean_of_means=float(np.mean(means)), spread=spread, max_pairwise_z=z, max_pairwise_z_independent=z_ind))
    eq = pd.DataFrame(rows)
    eq.to_csv(f"{csv_dir}/transfer_equal_weight.csv", index=False, float_format="%.5g")
    print(eq.to_string())
    pr = pd.DataFrame(pairs)
    pr.to_csv(f"{csv_dir}/transfer_equal_weight_pairs.csv", index=False, float_format="%.5g")
    print(f"same-weight pairs: {len(pr)}; largest |z| paired by seed: {pr['z_paired'].abs().max():.3f}; "
          f"pairs with |z| > 1.96: {int((pr['z_paired'].abs() > 1.96).sum())}; largest |difference|: {pr['diff'].abs().max():.3f} points")

    # ---------- weight response (G4a) ----------
    if g4a_csv != "-":
        v = load_rounds(g4a_csv)
        v = v[v["round"] == 4]
        own = None
        if g4b_csv:
            own = load_rounds(g4b_csv)
            own = own[own["round"] == 4]
        L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
             r"\caption{Mixed-round mispricing when the transfer weight is set by hand (tick measure, per cent)}\label{tab:weight}",
             r"\small", r"\begin{tabular}{@{}ll" + "r" * 5 + "@{}}", r"\toprule",
             r" & & \multicolumn{5}{c}{Transfer weight applied to the stayers} \\", r"\cmidrule(l){3-7}",
             r"Test asset & Trained on & 0 & 0.25 & 0.5 & 0.75 & 1 \\",
             r"\multicolumn{2}{@{}l}{Self-weight of stayers} & 0.600 & 0.675 & 0.750 & 0.825 & 0.900 \\", r"\midrule"]
        wrows = []
        for post in ASSETS:
            x = v[v["postAsset"] == post]
            big = post in ("randomWalk", "jumpCrash")
            vals, ovals = [], []
            for w in (0.0, 0.25, 0.5, 0.75, 1.0):
                g = x[np.isclose(x["transferWeight"], w)]
                # sessions with the same seed share random draws across training assets, so the seed is the unit
                by_seed = g.groupby("seed")["signedPct"].mean()
                s = mean_ci(by_seed)
                between = g.groupby("preAsset")["signedPct"].mean()
                vals.append(f2(s["mean"], 1 if big else 2))
                rec = dict(test_asset=post, weight=w, mean=s["mean"], se_by_seed=s["se"], n_seeds=s["n"], n_sessions=int(len(g)),
                           rd_mean=float(g["RD"].mean()),
                           spread_across_training_assets=float(between.max() - between.min()))
                if own is not None:
                    go = own[(own["postAsset"] == post) & np.isclose(own["transferWeight"], w)].set_index("seed")["signedPct"]
                    so = mean_ci(go)
                    dd = (go - by_seed).dropna()
                    sd = mean_ci(dd)
                    rec.update(own_mean=so["mean"], own_se=so["se"], own_n=so["n"], own_rd_mean=float(
                        own[(own["postAsset"] == post) & np.isclose(own["transferWeight"], w)]["RD"].mean()),
                        own_minus_others=sd["mean"], own_minus_others_se=sd["se"],
                        own_minus_others_z=sd["mean"] / sd["se"] if sd["se"] and sd["se"] > 0 else np.nan)
                    ovals.append(f2(so["mean"], 1 if big else 2))
                wrows.append(rec)
            L.append(f"{LABEL[post]} & the five other assets & " + " & ".join(vals) + r" \\")
            if ovals:
                L.append(" & the test asset itself & " + " & ".join(ovals) + r" \\")
                L.append(r"\addlinespace[2pt]")
        if L[-1].startswith(r"\addlinespace"):
            L.pop()
        L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
              r"\item Round 4 at the baseline, with the weight in the column in place of the correlation-based weight of the platform. "
              r"First line of each asset: mean over the five other training assets and seeds 1 to 200 (1,000 sessions per cell). "
              + (r"Second line: traders trained on the test asset itself, 200 sessions per cell; at weight 1 this is the baseline. " if own is not None else "")
              + r"The second header row is the self-weight the stayers carry into the mixed round at each weight; new traders have 0.6. "
              r"Sources: \texttt{g4a\_transfer\_weight\_rounds.csv}" + (r" and \texttt{g4b\_transfer\_weight\_own\_rounds.csv}." if own is not None else "."),
              r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
        write(f"{tex_dir}/tab_weight.tex", L)
        pd.DataFrame(wrows).to_csv(f"{csv_dir}/transfer_weight_response.csv", index=False, float_format="%.5g")
        # effect of the weight itself, paired by seed: weight 1 minus weight 0 (mean over the training assets)
        erows = []
        for post in ASSETS:
            x = v[v["postAsset"] == post]
            hi = x[np.isclose(x["transferWeight"], 1.0)].groupby("seed")["signedPct"].mean()
            lo = x[np.isclose(x["transferWeight"], 0.0)].groupby("seed")["signedPct"].mean()
            s = mean_ci((hi - lo).dropna())
            erows.append(dict(test_asset=post, contrast="weight 1 minus weight 0", mean_diff=s["mean"], se_paired=s["se"], lo=s["lo"], hi=s["hi"],
                              z=s["mean"] / s["se"] if s["se"] else np.nan, n_seeds=s["n"]))
        eff = pd.DataFrame(erows)
        eff.to_csv(f"{csv_dir}/transfer_weight_effect.csv", index=False, float_format="%.5g")
        print(eff.round(4).to_string())

    # ---------- comparison with Table 4 of version 7 ----------
    v7 = pd.read_csv(v7_csv)
    v7 = v7[v7["table"] == 4]
    comp = []
    for _, r in v7.iterrows():
        parts = [p.strip() for p in r["row"].replace("–", "-").split("-")]
        if len(parts) != 2 or parts[0] not in V7_NAME or parts[1] not in V7_NAME:
            continue
        pre, post = V7_NAME[parts[0]], V7_NAME[parts[1]]
        rnd = int(r["col"])
        g = d[(d["preAsset"] == pre) & (d["postAsset"] == post) & (d["round"] == rnd)]["signedPct"].dropna().to_numpy()
        if len(g) == 0:
            continue
        comp.append(dict(pre=pre, post=post, round=rnd, v7=r["value"], new_mean=g.mean(), new_sd=g.std(ddof=1),
                         p05=np.percentile(g, 5), p95=np.percentile(g, 95), v7_rank=float((g < r["value"]).mean()),
                         v7_inside_90=bool(np.percentile(g, 5) <= r["value"] <= np.percentile(g, 95))))
    comp = pd.DataFrame(comp)
    comp.to_csv(f"{csv_dir}/compare_v7_table4.csv", index=False, float_format="%.6g")
    print(f"version-7 Table 4 cells matched: {len(comp)}; inside the 5-95 range: {int(comp['v7_inside_90'].sum())} ({100 * comp['v7_inside_90'].mean():.1f}%)")
    mixed = comp[comp["round"] == 4]
    print(f"  mixed-round cells: {int(mixed['v7_inside_90'].sum())} of {len(mixed)} inside")


if __name__ == "__main__":
    main()
