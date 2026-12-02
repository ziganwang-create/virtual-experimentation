"""Baseline tables from grid G1 (cells <A>-<A>__base).

  tab_baseline.tex   round-level mispricing by asset: platform (tick) measure, RD, RAD
  tab_decomp.tex     decomposition for the four deterministic assets
  numbers_baseline.csv   every number printed in the two tables, with its source cell

Usage: python tables_baseline.py <g1_rounds_csv> <g1_decomp_csv> <out_tex_dir> <out_numbers_csv>
"""
import sys

import numpy as np
import pandas as pd

from common import ASSETS, DETERMINISTIC, LABEL, SHORT, ci, f2, load_rounds, mean_ci, write


def main():
    rounds_csv, decomp_csv, tex_dir, numbers_csv = sys.argv[1:5]
    d = load_rounds(rounds_csv)
    dec = pd.read_csv(decomp_csv)
    numbers = []

    def cell_name(a):
        return f"{SHORT[a]}-{SHORT[a]}__base"

    # ---------- Table: baseline by asset and round ----------
    L = []
    L += [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
          r"\caption{Mispricing by asset and round at the baseline, 200 sessions per asset (per cent)}\label{tab:baseline}",
          r"\small", r"\begin{tabular}{@{}llrrrr@{}}", r"\toprule",
          r" & & \multicolumn{3}{c}{Training rounds} & Mixed round \\", r"\cmidrule(lr){3-5}\cmidrule(l){6-6}",
          r"Asset & Measure & 1 & 2 & 3 & 4 \\",
          r" & Share of new traders & 1 & 0 & 0 & 0.5 \\",
          r" & Self-weight $\omega$ (new / experienced) & 0.6 & 0.7 & 0.8 & 0.6 / 0.9 \\", r"\midrule"]
    nsess = None
    for a in ASSETS:
        g = d[d["cell"] == cell_name(a)]
        if g.empty:
            continue
        nsess = g["seed"].nunique()
        rows = {"Platform (tick) measure": "signedPct", r"\quad over transactions only": "tradeSignedPct",
                r"\quad with the price in the denominator": "signedPctOverP", r"$\RD$": "RD", r"$\RAD$": "RAD"}
        first = True
        for lab, col in rows.items():
            means, cis = [], []
            for rnd in (1, 2, 3, 4):
                s = mean_ci(g.loc[g["round"] == rnd, col])
                means.append(f2(s["mean"]))
                cis.append(ci(s["lo"], s["hi"]))
                numbers.append(dict(table="tab_baseline", cell=cell_name(a), round=rnd, measure=col, stat="mean", value=s["mean"], n=s["n"]))
                numbers.append(dict(table="tab_baseline", cell=cell_name(a), round=rnd, measure=col, stat="lo", value=s["lo"], n=s["n"]))
                numbers.append(dict(table="tab_baseline", cell=cell_name(a), round=rnd, measure=col, stat="hi", value=s["hi"], n=s["n"]))
            L.append(f"{LABEL[a] if first else ''} & {lab} & " + " & ".join(means) + r" \\")
            if col == "signedPct":
                L.append(" & & " + " & ".join(r"{\footnotesize " + c + "}" for c in cis) + r" \\")
            first = False
        if a in ("randomWalk", "jumpCrash"):
            med = []
            for rnd in (1, 2, 3, 4):
                x = g.loc[g["round"] == rnd, "signedPct"].dropna()
                med.append(f2(float(np.median(x))))
                numbers.append(dict(table="tab_baseline", cell=cell_name(a), round=rnd, measure="signedPct", stat="median", value=float(np.median(x)), n=len(x)))
            L.append(" & Median of the tick measure & " + " & ".join(med) + r" \\")
        L.append(r"\addlinespace")
    L[-1] = r"\bottomrule"
    L += [r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          rf"\item Each asset is run in {nsess} sessions with seeds 1 to {nsess} at the baseline ($N=10$, four rounds, half of the traders replaced before round 4). "
          r"Cells are means across sessions; brackets are 95 per cent confidence intervals of the mean, with the session as the unit of observation. "
          r"The tick measure is equation~\eqref{eq:orig}; the two rows under it are the same average over transactions instead of ticks, and the tick average of $(P-\FV)/P$. $\RD$ and $\RAD$ are equation~\eqref{eq:rd}. "
          r"Source: \texttt{g1\_table1\_rounds.csv}, cells \texttt{XX-XX\_\_base}.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_baseline.tex", L)

    # ---------- Table: decomposition ----------
    L = []
    L += [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
          r"\caption{Where the mispricing comes from: beliefs, prices and the measure (per cent of the reference value)}\label{tab:decomp}",
          r"\small", r"\begin{tabular}{@{}lcrrrrrr@{}}", r"\toprule",
          r" & & \multicolumn{2}{c}{Belief gap} & Price minus & Tick weights & Tick & Price \\",
          r"Asset & Round & predicted & logged & mean belief & and stale prices & measure & position \\",
          r" & & (1) & (2) & (3) & (4) & (2)+(3)+(4) & (5) \\", r"\midrule"]
    cols = ["pred_gap", "belief_gap", "p_minus_b", "tick_resid", "tick", "price_position"]
    sep_periods = {}
    for a in DETERMINISTIC:
        g = dec[dec["cell"] == cell_name(a)]
        if g.empty:
            continue
        first = True
        for rnd in (1, 2, 3, 4):
            x = g[g["round"] == rnd]
            vals = []
            for c in cols:
                s = mean_ci(x[c]) if c in x else dict(mean=np.nan, n=0)
                numbers.append(dict(table="tab_decomp", cell=cell_name(a), round=rnd, measure=c, stat="mean", value=s["mean"], n=s["n"]))
                if c == "price_position":
                    # only where the two groups disagree: not in rounds 1 to 3, and not for the flat asset
                    show = rnd == 4 and a != "constantPerpetual"
                    vals.append(f2(s["mean"]) if show else ("--" if rnd == 4 else ""))
                    if rnd == 4 and "periods_separated" in x:
                        sep_periods[a] = float(x["periods_separated"].mean())
                else:
                    vals.append(f2(s["mean"]))
            L.append(f"{LABEL[a] if first else ''} & {rnd}{' (mixed)' if rnd == 4 else ''} & " + " & ".join(vals) + r" \\")
            first = False
        L.append(r"\addlinespace")
    L[-1] = r"\bottomrule"
    L += [r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Means over 200 sessions. Each gap is averaged over the 20 periods of a round after division by the reference value of the period. "
          r"(1) is the recursion of equation~\eqref{eq:gap}, or \eqref{eq:hetero} for the mixed round, with the self-weights of the round. "
          r"(2) is the mean posterior valuation logged from the traders. (3) uses the volume-weighted mean transaction price of each period. "
          r"(4) is the tick measure minus the period average of prices. "
          r"(5) is the position of the price between the mean beliefs of new and experienced traders in the mixed round: 0 at the more pessimistic group, 1 at the more optimistic one. "
          r"It is averaged over the periods in which the two group means differ by more than half a cent, on average "
          + ", ".join(f"{sep_periods[a]:.1f}" for a in ("linearDeclining", "linearGrowth", "cyclicalSine") if a in sep_periods)
          + r" of the 20 periods in the \LD, \LG\ and \CY\ markets; it is not reported for \CP, where the two groups hold the same belief and differ by that much in only "
          + (f"{sep_periods['constantPerpetual']:.1f}" if "constantPerpetual" in sep_periods else "few") + r" periods of 20. "
          r"Source: \texttt{results/g1\_decomp.csv}.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_decomp.tex", L)

    pd.DataFrame(numbers).to_csv(numbers_csv, index=False, float_format="%.6g")
    print("wrote", numbers_csv)


if __name__ == "__main__":
    main()
