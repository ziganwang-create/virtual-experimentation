"""Tables from grid G1 (the 66 same-asset cells of Table 1 in version 7).

  tab_treatments.tex   main text: round 1 and mixed round, four deterministic assets, eleven parameter rows
  app_table1.tex       appendix: every round of every cell, with the single-session value of version 7 beside it
  compare_v7.csv       version-7 value, new mean, sd, 5th and 95th percentile of sessions, and the percentile
                       rank of the version-7 value in the new session distribution

Column layout of version 7 (data/v7_tables.csv): cols 1-6 training rounds, col 7 mixed round, col 8 the round
after the mixed round (only when R = 8, r = 7).

Usage: python tables_g1.py <g1_rounds_csv> <v7_tables_csv> <out_tex_dir> <out_compare_csv>
"""
import re
import sys

import numpy as np
import pandas as pd

from common import ASSETS, DETERMINISTIC, LABEL, SHORT, V7_BLOCK, ci, f2, load_rounds, mean_ci, write

ROWS = [
    ("base", "Baseline"),
    ("N100", r"$N=100$"),
    ("R6r6", r"$R=6$, $r=6$"),
    ("R8r7", r"$R=8$, $r=7$"),
    ("srr40", "40\\% new traders"),
    ("srr30", "30\\% new traders"),
    ("srr20", "20\\% new traders"),
    ("alpha09", r"$\alpha_0=0.9$"),
    ("alpha08", r"$\alpha_0=0.8$"),
    ("omega09", r"$\omega_0=0.9$"),
    ("sigma10", r"$\sigma_0=10$"),
]
MIXED_ROUND = {"R6r6": 6, "R8r7": 7}


def v7_row_key(label):
    s = label.replace(" ", "")
    if "N=100" in s:
        return "N100"
    if "R=6,r=6" in s:
        return "R6r6"
    if "R=8,r=7" in s:
        return "R8r7"
    for k, pat in (("srr40", "SRR=40%"), ("srr30", "SRR=30%"), ("srr20", "SRR=20%")):
        if pat in s:
            return k
    if "α0=0.9" in s:
        return "alpha09"
    if "α0=0.8" in s:
        return "alpha08"
    if "ω0=0.9" in s:
        return "omega09"
    if "σ0=10" in s:
        return "sigma10"
    return "base"


def v7_round(col, key):
    """Map a version-7 column to the round number of the session."""
    mixed = MIXED_ROUND.get(key, 4)
    if col <= 6:
        return col
    if col == 7:
        return mixed
    return mixed + 1


def main():
    rounds_csv, v7_csv, tex_dir, compare_csv = sys.argv[1:5]
    d = load_rounds(rounds_csv)
    v7 = pd.read_csv(v7_csv)
    v7 = v7[v7["table"] == 1].copy()
    v7["key"] = v7["row"].map(v7_row_key)
    v7["round"] = [v7_round(c, k) for c, k in zip(v7["col"], v7["key"])]

    # ---------- comparison with version 7 ----------
    comp = []
    for a in ASSETS:
        block = f"{V7_BLOCK[a]} - {V7_BLOCK[a]}"
        for key, _ in ROWS:
            cell = f"{SHORT[a]}-{SHORT[a]}__{key}"
            g = d[d["cell"] == cell]
            if g.empty:
                continue
            for rnd, x in g.groupby("round"):
                vals = x["signedPct"].dropna().to_numpy()
                old = v7[(v7["block"] == block) & (v7["key"] == key) & (v7["round"] == rnd)]["value"]
                old = float(old.iloc[0]) if len(old) else np.nan
                rec = dict(asset=a, key=key, cell=cell, round=int(rnd), sessions=len(vals), new_mean=vals.mean(),
                           new_sd=vals.std(ddof=1), new_median=np.median(vals), p05=np.percentile(vals, 5),
                           p95=np.percentile(vals, 95), v7=old)
                rec["new_se"] = rec["new_sd"] / np.sqrt(len(vals))
                rec["v7_rank"] = float((vals < old).mean()) if np.isfinite(old) else np.nan
                rec["v7_inside_90"] = bool(rec["p05"] <= old <= rec["p95"]) if np.isfinite(old) else None
                # Version 7 printed one decimal: the true value lies within 0.05 of the printed one.
                rec["v7_inside_90_rounding"] = bool(rec["p05"] <= old + 0.05 and old - 0.05 <= rec["p95"]) if np.isfinite(old) else None
                comp.append(rec)
    comp = pd.DataFrame(comp)
    comp.to_csv(compare_csv, index=False, float_format="%.6g")
    have = comp.dropna(subset=["v7"])
    print(f"version-7 cells matched: {len(have)}; inside the 5-95 range of the new sessions: {int(have['v7_inside_90'].sum())} "
          f"({100 * have['v7_inside_90'].mean():.1f}%)")
    for a in ASSETS:
        h = have[have["asset"] == a]
        print(f"  {LABEL[a]:16s} {int(h['v7_inside_90'].sum()):3d} of {len(h):3d} inside")

    # ---------- main-text table: round 1 and mixed round ----------
    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{Treatments: the tick measure in round 1 and in the mixed round (per cent)}\label{tab:treatments}",
         r"\footnotesize", r"\begin{tabular}{@{}l" + "rr" * 4 + "@{}}", r"\toprule",
         " & " + " & ".join(rf"\multicolumn{{2}}{{c}}{{{LABEL[a]}}}" for a in DETERMINISTIC) + r" \\",
         "".join(rf"\cmidrule(lr){{{2 + 2 * i}-{3 + 2 * i}}}" for i in range(4)),
         "Treatment & " + " & ".join(["Round 1 & Mixed"] * 4) + r" \\", r"\midrule"]
    shown_se = []
    for key, lab in ROWS:
        cells = []
        for a in DETERMINISTIC:
            c = comp[(comp["asset"] == a) & (comp["key"] == key)]
            mixed = MIXED_ROUND.get(key, 4)
            r1 = c[c["round"] == 1]["new_mean"]
            rm = c[c["round"] == mixed]["new_mean"]
            cells += [f2(float(r1.iloc[0])) if len(r1) else "--", f2(float(rm.iloc[0])) if len(rm) else "--"]
            shown_se += list(c[c["round"].isin([1, mixed])]["new_se"])
        L.append(f"{lab} & " + " & ".join(cells) + r" \\")
    max_se = float(np.nanmax(shown_se))
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Means over 200 sessions per cell. Each row changes one setting of the baseline; the rows $R=6$ and $R=8$ change the number of training rounds and the replacement round together. "
          r"``Mixed'' is the first round after replacement (round 4, 6 or 7). With $\omega_0=0.9$ the self-weight of experienced traders exceeds one (Section~\ref{sec:experience}). "
          rf"The largest standard error among the entries is {f2(max_se)}. Source: \texttt{{g1\_table1\_rounds.csv}}.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_treatments.tex", L)

    # ---------- appendix: full replication of Table 1 ----------
    L = [r"\section{Table 1 of version 7, replicated over 200 sessions}\label{app:table1}", "",
         r"For every cell of Table 1 of version 7 the table below gives the mean of the platform's tick measure over 200 seeded sessions, "
         r"the 5th and 95th percentiles of the sessions in brackets, and in italics the single-session value printed in version 7. "
         r"A dagger marks a version-7 value outside that range.", ""]
    n_out = int((~have["v7_inside_90"].astype(bool)).sum())
    by_asset = ", ".join(f"{int(have[have['asset'] == a]['v7_inside_90'].sum())} of {int((have['asset'] == a).sum())} for {LABEL[a]}" for a in ASSETS)
    n_round = int(have["v7_inside_90_rounding"].astype(bool).sum())
    by_asset_round = ", ".join(f"{int(have[have['asset'] == a]['v7_inside_90_rounding'].astype(bool).sum())} for {LABEL[a]}" for a in ASSETS)
    cp = have[have["asset"] == "constantPerpetual"]
    cp_width = float((cp["p95"] - cp["p05"]).median())
    L += [rf"Of the {len(have)} values of version 7 that can be matched to a cell and a round, {len(have) - n_out} lie inside the 5th to 95th percentile range of the new sessions: "
          rf"{by_asset}. Version 7 printed one decimal, so a value near the edge of a narrow range can be moved out by rounding alone. "
          rf"Counting a value as inside when the interval of numbers that round to it overlaps the range gives {n_round} of {len(have)} ({by_asset_round}). "
          rf"Rounding therefore does not explain the low count of the \CP\ market, whose ranges have a median width of {f2(cp_width)} point; I have no explanation for it.", ""]
    for a in ASSETS:
        L += [r"\begin{center}\scriptsize\setlength{\tabcolsep}{2pt}", r"\begin{longtable}{@{}l" + "r" * 8 + "@{}}",
              rf"\multicolumn{{9}}{{l}}{{\textbf{{{LABEL[a]}}} (trained and tested on the same asset; per cent)}} \\", r"\toprule",
              r" & \multicolumn{6}{c}{Training round} & Mixed & After \\", r"\cmidrule(lr){2-7}",
              r"Treatment & 1 & 2 & 3 & 4 & 5 & 6 & & \\", r"\midrule", r"\endhead"]
        for key, lab in ROWS:
            c = comp[(comp["asset"] == a) & (comp["key"] == key)].set_index("round")
            mixed = MIXED_ROUND.get(key, 4)
            slots = list(range(1, mixed)) + [None] * (6 - (mixed - 1)) + [mixed, mixed + 1 if (mixed + 1) in c.index else None]
            big = a in ("randomWalk", "jumpCrash")
            dg = 1 if big else 2
            l1, l2, l3 = [], [], []
            for rnd in slots:
                if rnd is None or rnd not in c.index:
                    l1.append("")
                    l2.append("")
                    l3.append("")
                    continue
                x = c.loc[rnd]
                l1.append(f2(x["new_mean"], dg))
                l2.append(r"{\tiny " + ci(x["p05"], x["p95"], 1) + "}")
                if np.isfinite(x["v7"]):
                    mark = "" if x["v7_inside_90"] else r"$^{\dagger}$"
                    l3.append(r"\textit{" + f2(x["v7"], 1) + "}" + mark)
                else:
                    l3.append("")
            L.append(f"{lab} & " + " & ".join(l1) + r" \\*")
            L.append(" & " + " & ".join(l2) + r" \\*")
            L.append(r"\quad\textit{version 7} & " + " & ".join(l3) + r" \\")
            L.append(r"\addlinespace[2pt]")
        L += [r"\bottomrule", r"\end{longtable}", r"\addtocounter{table}{-1}", r"\end{center}", ""]
    write(f"{tex_dir}/app_table1.tex", L)


if __name__ == "__main__":
    main()
