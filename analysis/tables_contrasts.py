"""Paired contrasts behind the main statements of the paper (the contrasts fixed in the plan before the runs).

Every cell uses seeds 1 to 200. A contrast between two rounds of a cell is paired by session; a contrast
between two cells is paired by seed. Each entry is the mean of the 200 paired differences with the 95 per
cent normal interval of that mean.

  tab_contrasts.tex   appendix table
  contrasts.csv       every contrast: mean difference, standard error, interval, share of pairs with a
                      positive difference, number of pairs

Usage: python tables_contrasts.py <g1_rounds> <g1_decomp> <g2_rounds> <g3_rounds> <g5_decomp> <tex_dir> <csv_dir>
"""
import sys

import numpy as np
import pandas as pd

from common import ASSETS, DETERMINISTIC, LABEL, SHORT, f2, load_rounds, mean_ci, write

BIG = ("randomWalk", "jumpCrash")
WORDS = {2: "Two", 3: "Three", 5: "Five"}


def paired(a, b):
    """Stats of a - b over the common index."""
    j = pd.concat([a.rename("a"), b.rename("b")], axis=1, join="inner").dropna()
    d = j["a"] - j["b"]
    s = mean_ci(d)
    s["share_pos"] = float((d > 0).mean()) if len(d) else np.nan
    return s


def main():
    g1r, g1d, g2r, g3r, g5d, tex_dir, csv_dir = sys.argv[1:8]
    R1 = load_rounds(g1r)
    D1 = pd.read_csv(g1d)
    R2 = load_rounds(g2r)
    R3 = load_rounds(g3r)
    D5 = pd.read_csv(g5d)
    out = []

    def rec(panel, label, asset, s, source):
        out.append(dict(panel=panel, contrast=label, asset=asset, mean_diff=s["mean"], se=s["se"], lo=s["lo"], hi=s["hi"],
                        share_pos=s.get("share_pos", np.nan), n=s["n"], source=source))

    # ---------- Panel A: rounds of the baseline cell, paired by session ----------
    for a in ASSETS:
        g = R1[R1["cell"] == f"{SHORT[a]}-{SHORT[a]}__base"]
        w = g.pivot(index="seed", columns="round", values="signedPct")
        rd1 = g[g["round"] == 1].set_index("seed")["RD"]
        rec("A", "Round 3 minus round 1", a, paired(w[3], w[1]), "g1 base")
        rec("A", "Mixed round minus round 3", a, paired(w[4], w[3]), "g1 base")
        rec("A", "Mixed round minus round 1", a, paired(w[4], w[1]), "g1 base")
        rec("A", r"Tick measure minus $\RD$, round 1", a, paired(w[1], rd1), "g1 base")

    # ---------- Panel B: composition and training asset, paired by seed ----------
    t3 = R3[R3["round"] == 4]
    for a in ASSETS:
        cell = lambda k: t3[t3["cell"] == f"{SHORT[a]}-{SHORT[a]}__srr{k:03d}"].set_index("seed")["signedPct"]
        none = cell(100)
        for share, k in ((0.2, 80), (0.3, 70), (0.5, 50), (1.0, 0)):
            lab = "All experienced minus none" if share == 1.0 else f"{WORDS[int(share * 10)]} experienced in ten, minus none"
            rec("B", lab, a, paired(cell(k), none), "g3")
    t2 = R2[R2["round"] == 4]
    for a in ASSETS:
        x = t2[t2["postAsset"] == a]
        own = x[x["preAsset"] == a].set_index("seed")["signedPct"]
        zero = x[(x["preAsset"] != a) & (x["transferWeightApplied"].round(3) == 0)]
        if zero.empty:
            continue
        rec("B", "Weight-0 training asset minus own asset", a,
            paired(zero.groupby("seed")["signedPct"].mean(), own), "g2")

    # ---------- Panel C: price minus mean belief in the mixed round, paired by seed ----------
    d1 = D1[D1["round"] == 4]
    d5 = D5[D5["round"] == 4]
    for a in DETERMINISTIC:
        s = SHORT[a]
        base = d1[d1["cell"] == f"{s}-{s}__base"].set_index("seed")["p_minus_b"]
        c5 = lambda k: d5[d5["cell"] == f"{s}-{s}__{k}"].set_index("seed")["p_minus_b"]
        rec("C", "One common self-weight minus two groups", a, paired(c5("homog075_sigoff"), c5("mixed_sigoff")), "g5")
        rec("C", "Thirty shares minus two to four", a, paired(c5("inv30"), base), "g5, g1")
        rec("C", "Scarce cash minus ample cash", a, paired(c5("cashlow"), base), "g5, g1")

    t = pd.DataFrame(out)
    t.to_csv(f"{csv_dir}/contrasts.csv", index=False, float_format="%.5g")
    pd.set_option("display.width", 220)
    print(t.round(3).to_string())

    # ---------- LaTeX ----------
    titles = {"A": "A. Baseline cell (tick measure, paired by session)",
              "B": "B. Test round (tick measure, paired by seed)",
              "C": "C. Mixed round: price minus mean belief (paired by seed)"}
    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{Paired contrasts behind the main statements (percentage points)}\label{tab:contrasts}",
         r"\footnotesize", r"\begin{tabular}{@{}l" + "r" * 6 + "@{}}", r"\toprule",
         "Contrast & " + " & ".join(LABEL[a] for a in ASSETS) + r" \\", r"\midrule"]
    for p in ("A", "B", "C"):
        L.append(rf"\multicolumn{{7}}{{@{{}}l}}{{\textit{{{titles[p]}}}}} \\")
        x = t[t["panel"] == p]
        for lab in x["contrast"].drop_duplicates():
            y = x[x["contrast"] == lab].set_index("asset")
            m, c = [], []
            for a in ASSETS:
                if a not in y.index:
                    m.append("--")
                    c.append("")
                    continue
                # one decimal for the two stochastic assets, unless the contrast itself is a fraction of a point
                dg = 1 if (a in BIG and abs(float(y.loc[a, "hi"]) - float(y.loc[a, "lo"])) >= 1) else 2
                m.append(f2(float(y.loc[a, "mean_diff"]), dg))
                c.append(r"{\scriptsize [" + f2(float(y.loc[a, "lo"]), dg) + ", " + f2(float(y.loc[a, "hi"]), dg) + "]}")
            L.append(f"{lab} & " + " & ".join(m) + r" \\*")
            L.append(" & " + " & ".join(c) + r" \\")
        L.append(r"\addlinespace")
    L[-1] = r"\bottomrule"
    L += [r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Each entry is the mean of 200 paired differences, with the 95 per cent interval of that mean in brackets. "
          r"Panel A pairs two rounds of the same session; panels B and C pair two cells by seed. The mixed round is round 4. "
          r"In panel B ``none'' is a test round with ten new traders, and the last row compares traders trained on an asset to which the platform gives transfer weight 0 "
          r"(the mean over those assets) with traders trained on the test asset. Panel C uses the logged mean belief and is not computed for the two stochastic assets; its rows are the first test (both cells with equal noise), thirty shares per trader against two to four, and cash of 100 to 300 cents against 800 to 1,200. "
          r"Sources: \texttt{g1\_table1}, \texttt{g2\_table4}, \texttt{g3\_composition} and \texttt{g5\_sensitivity} output files; all contrasts are in \texttt{results/contrasts.csv}.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_contrasts.tex", L)


if __name__ == "__main__":
    main()
