"""Write the LaTeX table of analytic belief-gap predictions from results/analytic_prediction.csv.

Usage: python make_tab_analytic.py <analytic_prediction.csv> <out_tex>
"""
import csv
import sys

from common import write

LABEL = {"linearDeclining": "Linear Declining", "constantPerpetual": "Perpetual",
         "linearGrowth": "Linear Growth", "cyclicalSine": "Cyclical"}
OMEGAS = ["0.6", "0.7", "0.8", "0.9"]


def fmt(x):
    v = float(x)
    if abs(v) < 0.005:
        return "0.00"
    return f"{v:.2f}".replace("-", "$-$")


def main():
    src, out = sys.argv[1], sys.argv[2]
    rows = {}
    with open(src, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            rows[(r["asset"], f"{float(r['omega']):.1f}")] = r
    lines = []
    lines.append(r"\begin{table}[H]")
    lines.append(r"\centering")
    lines.append(r"\begin{threeparttable}")
    lines.append(r"\caption{Round-level mispricing implied by belief inertia alone (per cent)}\label{tab:analytic}")
    lines.append(r"\small")
    lines.append(r"\begin{tabular}{@{}lrrrrcrrrr@{}}")
    lines.append(r"\toprule")
    lines.append(r" & \multicolumn{4}{c}{Mean of $D_t/\FV_t$} & & \multicolumn{4}{c}{$\RD$: mean of $D_t$ over mean $\FV$} \\")
    lines.append(r"\cmidrule(lr){2-5}\cmidrule(lr){7-10}")
    lines.append(r"Self-weight $\omega$ & 0.6 & 0.7 & 0.8 & 0.9 & & 0.6 & 0.7 & 0.8 & 0.9 \\")
    lines.append(r"Rounds of experience of every trader & 0 & 1 & 2 & 3 & & 0 & 1 & 2 & 3 \\")
    lines.append(r"\midrule")
    for a in ["linearDeclining", "constantPerpetual", "linearGrowth", "cyclicalSine"]:
        left = " & ".join(fmt(rows[(a, w)]["signed_pct"]) for w in OMEGAS)
        right = " & ".join(fmt(rows[(a, w)]["rd_pct"]) for w in OMEGAS)
        lines.append(f"{LABEL[a]} & {left} & & {right} \\\\")
    lines.append(r"\bottomrule")
    lines.append(r"\end{tabular}")
    lines.append(r"\begin{tablenotes}\footnotesize")
    lines.append(r"\item Computed from equation~\eqref{eq:gap} with $T=20$, a common self-weight, $\alpha=1$ and no noise. "
                 r"The left panel weights every period equally and divides each gap by the reference value of the period, "
                 r"as the platform's measure does when prices equal mean beliefs. "
                 r"The second header row gives the experience at which the platform's schedule assigns that self-weight; every trader in the market is given the same one, "
                 r"so the columns correspond to rounds 1 to 3 of the baseline and to no round of it for $\omega=0.9$ (its round 4 mixes 0.6 and 0.9). "
                 r"Source: \texttt{results/analytic\_prediction.csv}.")
    lines.append(r"\end{tablenotes}")
    lines.append(r"\end{threeparttable}")
    lines.append(r"\end{table}")
    write(out, lines)


if __name__ == "__main__":
    main()
