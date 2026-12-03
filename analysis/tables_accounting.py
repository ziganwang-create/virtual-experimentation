"""LaTeX tables of the two-part accounting (Section 8 of the paper).

  tab_accounting.tex   formula traders in the three payoff-consistent markets, by endowment and round:
                       relative deviation of the falling, flat and rising market, the part that changes
                       sign with the direction of the value (L) and the part that does not (W)
  tab_stockl.tex       the three deterministic regimes of Stoeckl, Huber and Kirchler (2015) in currency
                       units, beside the belief recursion with the self-weight fitted to their falling regime

Inputs are the files written by accounting_lw.py and human_lag.py.

Usage: python -s analysis/tables_accounting.py <accounting_lw.csv> <human_lag_stockl2015.csv> <tex_dir>
"""
import sys

import pandas as pd

from common import ci, f2, write

VARIANTS = [("base", "800 to 1,200 cents, 2 to 4 shares (default)"),
            ("cashlow", "100 to 300 cents, 2 to 4 shares"),
            ("cashvlow", "30 to 90 cents, 2 to 4 shares"),
            ("inv30", "800 to 1,200 cents, 30 shares")]
ROUNDS = [(1, "1, ten new"), (3, "3, ten experienced"), (4, "4, five and five")]


def main():
    acc_path, human_path, tex_dir = sys.argv[1:4]
    a = pd.read_csv(acc_path)
    a = a[a.side == "model"]

    def get(variant, rnd, q):
        r = a[(a.variant == variant) & (a["round"] == rnd) & (a.quantity == q)]
        return r.iloc[0]

    L = [r"\begin{table}[H]", r"\centering",
         r"\caption{Two parts of mispricing in mirror markets: formula traders (relative deviation, per cent)}\label{tab:accounting}",
         r"\begin{threeparttable}", r"\small",
         r"\begin{tabular}{@{}llrrrrrl@{}}", r"\toprule",
         r"Endowment per trader & Round & Falling & Flat & Rising & $L$ & $W$ & 95\% interval of $W$ \\",
         r"\midrule"]
    for i, (v, label) in enumerate(VARIANTS):
        if i:
            L.append(r"\addlinespace")
        for j, (rnd, rl) in enumerate(ROUNDS):
            w = get(v, rnd, "W = (fall + rise)/2")
            L.append(" & ".join([label if j == 0 else "", rl,
                                 f2(get(v, rnd, "RD falling")["mean"]), f2(get(v, rnd, "RD flat")["mean"]), f2(get(v, rnd, "RD rising")["mean"]),
                                 f2(get(v, rnd, "L = (fall - rise)/2")["mean"]), f2(w["mean"]), ci(w["lo"], w["hi"])]) + r" \\")
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item The falling, flat and rising markets of Section~\ref{sec:llmfree}: values of 100 to 5, 50, and 5 to 100 cents over twenty periods. 200 seeded sessions per market and endowment; the same seed gives the same endowments in the three markets. $L$ is half the difference between the falling and the rising market and $W$ half their sum, computed seed by seed; the interval is the paired 95 per cent interval of the mean of $W$. In round 4 half of the traders are new and half have played three rounds. Sources: \texttt{m1\_markets} and \texttt{m2\_markets} output files.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_accounting.tex", L)

    h = pd.read_csv(human_path).set_index("regime")
    w = h["self_weight_fitted_on_falling"].iloc[0]
    order = ["falling", "flat", "rising"]

    def row(label, col, digits=1, plus=True):
        cells = []
        for k in order:
            x = h.loc[k, col]
            s = f2(x, digits)
            if plus and x > 0 and float(f"{x:.{digits}f}") != 0:
                s = "$+$" + s
            cells.append(s)
        return label + " & " + " & ".join(cells) + r" \\"

    S = [r"\begin{table}[H]", r"\centering",
         r"\caption{The three deterministic regimes of \citet{stockl2015} in currency units, and the belief recursion with one fitted weight}\label{tab:stockl}",
         r"\begin{threeparttable}", r"\small",
         r"\begin{tabular}{@{}p{8.6cm}rrr@{}}", r"\toprule",
         r" & Falling & Flat & Rising \\", r"\midrule",
         r"\emph{Their markets (six per regime)} \\",
         row("Relative deviation, per cent of the mean value", "rd_pct"),
         row("Mean fundamental value, Taler", "mean_fv", 0, plus=False),
         row("Mean price minus value, Taler", "gap_taler"),
         r"\quad the same in periods of value change (3 Taler per period) & " + f2(h.loc["falling", "gap_in_periods_of_change"], 1) + " & -- & " + f2(abs(h.loc["rising", "gap_in_periods_of_change"]), 1) + r" \\",
         r"\quad range over the six markets, Taler & " + " & ".join(f"{f2(h.loc[k, 'gap_taler_min'], 1)} to {f2(h.loc[k, 'gap_taler_max'], 1)}" for k in order) + r" \\",
         r"\addlinespace",
         rf"\emph{{Belief recursion, $\omega={w:.2f}$ fitted to the falling regime}} \\",
         row("Mean belief minus value, Taler", "predicted_gap_taler"),
         row("Relative deviation, per cent of the mean value", "predicted_rd_pct"),
         r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
         r"\item Their markets: relative deviation from the corrected Tables 2 and 5 of \citet{stockl2015}. The value paths are read from their Figure 1: 45 Taler in the first of fifteen periods in every regime, then falling by 3 per period, constant, or rising by 3 per period. Relative deviation times the mean value is the mean over periods of price minus value. One market of the falling regime ended after eleven periods and one of the flat regime after twelve; their mean values are computed over the periods played. Recursion: Proposition~\ref{prop:inertia} with a common self-weight, the mean gap over fifteen periods. The weight is the one that reproduces the falling regime; the rising column is then implied, and the flat column is zero by construction. Source: \texttt{analysis/human\_lag.py}.",
         r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_stockl.tex", S)
    print("wrote tab_accounting.tex and tab_stockl.tex; fitted weight", round(float(w), 3))


if __name__ == "__main__":
    main()
