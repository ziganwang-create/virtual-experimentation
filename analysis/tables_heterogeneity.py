"""LaTeX table of disagreement among language-model traders (Section 7 of the paper), from the files
written by heterogeneity_llm.py and disagreement_trade.py for the sessions of 2 December (three models of
one provider) and of 3 December 2026 (one model of a second provider, baseline arm).

Usage: python -s analysis/tables_heterogeneity.py <results_dir> <tex_dir>
"""
import sys

import numpy as np
import pandas as pd

ROWS = [("free_nano", r"\texttt{gpt-5.4-nano}"), ("free_mini", r"\texttt{gpt-5.4-mini}"), ("free_full", r"\texttt{gpt-5.4}"), ("free_dsflash", r"\texttt{deepseek-flash}")]
MARKETS = [("falling", "Falling"), ("flat", "Flat"), ("rising", "Rising")]


def f(x, d=1):
    if x is None or not np.isfinite(x):
        return "--"
    s = f"{x:.{d}f}"
    if float(s) == 0:
        s = f"{0:.{d}f}"
    return s.replace("-", "$-$")


def main():
    res, tex = sys.argv[1], sys.argv[2]
    h = pd.concat([pd.read_csv(f"{res}/llm_heterogeneity.csv"), pd.read_csv(f"{res}/deepseek_heterogeneity.csv")], ignore_index=True)
    t = pd.concat([pd.read_csv(f"{res}/llm_disagreement_trade.csv"), pd.read_csv(f"{res}/deepseek_disagreement_trade.csv")], ignore_index=True)
    L = [r"\begin{table}[H]", r"\centering",
         r"\caption{Disagreement among language-model traders who are given the same information}\label{tab:hetero}",
         r"\begin{threeparttable}", r"\footnotesize",
         r"\begin{tabular}{@{}llrrrrrrrr@{}}", r"\toprule",
         r" & & & \multicolumn{3}{c}{Stated values, per cent} & \multicolumn{2}{c}{Far answer after} & \multicolumn{2}{c}{Periods with a trade, \%} \\",
         r"\cmidrule(lr){4-6}\cmidrule(lr){7-8}\cmidrule(l){9-10}",
         r"Model & Market & Sessions & at the value & far & all ten equal & a far one & another & traders disagree & traders agree \\", r"\midrule"]
    for i, (tag, label) in enumerate(ROWS):
        if i:
            L.append(r"\addlinespace")
        for j, (mk, ml) in enumerate(MARKETS):
            a = h[(h.tag == tag) & (h.market == mk)]
            b = t[(t.tag == tag) & (t.market == mk)]
            if a.empty:
                continue
            a, b = a.iloc[0], b.iloc[0]
            L.append(" & ".join([label if j == 0 else "", ml, str(int(a["sessions"])), f(a["exact_share"]), f(a["far_share"]), f(a["periods_all_same_share"]),
                                 f(a["far_after_far"]), f(a["far_after_ok"]), f(b["trade_share_when_disagree"]), f(b["trade_share_when_agree"])]) + r" \\")
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Traders who set their own prices in the three payoff-consistent markets; ten traders of one model per session, all given the same rules and the fundamental value of every period. ``At the value'': stated values within one per cent of the mean value of the fundamental value. ``Far'': more than 25 per cent of the mean value away. ``All ten equal'': share of periods in which the ten traders state the same value. ``Far answer after a far one'' is the share of far answers among those whose trader gave a far answer in the period before, and ``after another'' the share among the rest. The last two columns give the share of periods with at least one trade, for periods in which the stated values of the ten traders differ and for periods in which they are the same; ``--'' means that no such period occurred. The \texttt{deepseek-flash} rows are the baseline arm of Table~\ref{tab:llmds}. Sources: \texttt{llm\_heterogeneity.csv}, \texttt{llm\_disagreement\_trade.csv} and their \texttt{deepseek\_} counterparts.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    from common import write
    write(f"{tex}/tab_hetero.tex", L)
    print("wrote tab_hetero.tex")


if __name__ == "__main__":
    main()
