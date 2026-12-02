"""Tables from grid G5: tests of the mixed-round mechanism, and sensitivity to fixed settings.

  tab_mixedtests.tex   disagreement, supply of shares and buying power in the mixed round
  tab_cashcomp.tex     composition of experience with ample and with scarce cash
  tab_sensitivity.tex  risk-neutral traders, ticks per period, six traders
  mixed_tests.csv, sensitivity.csv

Usage: python tables_g5.py <g5_rounds> <g5_decomp> <g1_rounds> <g1_decomp> <g3_rounds> <g3_decomp> <tex_dir> <csv_dir>
"""
import sys

import numpy as np
import pandas as pd

from common import DETERMINISTIC, LABEL, SHORT, f2, load_rounds, mean_ci, write


def stats(rounds, decomp, cell, rnd):
    g = rounds[(rounds["cell"] == cell) & (rounds["round"] == rnd)]
    x = decomp[(decomp["cell"] == cell) & (decomp["round"] == rnd)]
    if g.empty:
        return None
    s = mean_ci(g["signedPct"])
    return dict(cell=cell, round=rnd, n=s["n"], tick=s["mean"], se=s["se"], rd=mean_ci(g["RD"])["mean"],
                belief_gap=x["belief_gap"].mean(), p_minus_b=x["p_minus_b"].mean(),
                price_position=x["price_position"].mean() if "price_position" in x else np.nan,
                trades=g["nTrades"].mean(), neg_inv=(g["negInvAgentTicks"] / g["agentTicks"]).mean(),
                neg_cash=(g["negCashAgentTicks"] / g["agentTicks"]).mean())


def main():
    g5r, g5d, g1r, g1d, g3r, g3d, tex_dir, csv_dir = sys.argv[1:9]
    R5, D5 = load_rounds(g5r), pd.read_csv(g5d)
    R1, D1 = load_rounds(g1r), pd.read_csv(g1d)
    R3, D3 = load_rounds(g3r), pd.read_csv(g3d)

    # ---------- mechanism tests in the mixed round ----------
    spec = [
        ("base", "Baseline: five new, five experienced", R1, D1),
        ("mixed_sigoff", "Same, with equal noise for all", R5, D5),
        ("homog075_sigoff", r"Common self-weight 0.75, equal noise", R5, D5),
        ("inv10", "Ten shares per trader", R5, D5),
        ("inv30", "Thirty shares per trader", R5, D5),
        ("cashlow", "Cash of 100 to 300 cents per trader", R5, D5),
    ]
    rows = []
    for a in DETERMINISTIC:
        for key, lab, R, D in spec:
            s = stats(R, D, f"{SHORT[a]}-{SHORT[a]}__{key}", 4)
            if s:
                s.update(asset=a, key=key, label=lab)
                rows.append(s)
    t = pd.DataFrame(rows)
    t.to_csv(f"{csv_dir}/mixed_tests.csv", index=False, float_format="%.5g")
    # all four deterministic assets: the flat one is the case with no disagreement between the groups
    assets3 = list(DETERMINISTIC)
    k3 = len(assets3)
    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{Why prices exceed mean beliefs in the mixed round (round 4, per cent)}\label{tab:mixedtests}",
         r"\footnotesize", r"\begin{tabular}{@{}l" + "rrr" * k3 + "@{}}", r"\toprule",
         " & " + " & ".join(rf"\multicolumn{{3}}{{c}}{{{LABEL[a]}}}" for a in assets3) + r" \\",
         "".join(rf"\cmidrule(lr){{{2 + 3 * i}-{4 + 3 * i}}}" for i in range(k3)),
         "Variant & " + " & ".join(["Price & Belief & Diff."] * k3) + r" \\", r"\midrule"]
    for key, lab, _, _ in spec:
        vals = []
        for a in assets3:
            x = t[(t["asset"] == a) & (t["key"] == key)]
            if x.empty:
                vals += ["--", "--", "--"]
            else:
                x = x.iloc[0]
                vals += [f2(x["tick"]), f2(x["belief_gap"]), f2(x["p_minus_b"])]
        L.append(f"{lab} & " + " & ".join(vals) + r" \\")
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Means over 200 sessions per cell. ``Price'' is the tick measure, ``Belief'' the logged mean posterior against the reference value, ``Diff.'' the period average of price minus mean belief. "
          r"In the third row all ten traders have the self-weight 0.75 in every round, the average of 0.6 and 0.9, so the mean belief is close to that of the mixed market while the two groups no longer disagree. "
          r"Default endowments are two to four shares and 800 to 1,200 cents. Sources: \texttt{g1\_table1} and \texttt{g5\_sensitivity} output files.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_mixedtests.tex", L)

    # ---------- composition with ample and scarce cash ----------
    rows = []
    for a in DETERMINISTIC:
        s = SHORT[a]
        for share, g3cell, g5cell in ((0.2, f"{s}-{s}__srr080", f"{s}-{s}__cashlow_srr80"),
                                      (0.5, f"{s}-{s}__srr050", f"{s}-{s}__cashlow"),
                                      (0.8, f"{s}-{s}__srr020", f"{s}-{s}__cashlow_srr20")):
            x = stats(R3, D3, g3cell, 4)
            y = stats(R5, D5, g5cell, 4)
            if x and y:
                rows.append(dict(asset=a, share_experienced=share, ample_tick=x["tick"], ample_belief=x["belief_gap"], ample_diff=x["p_minus_b"],
                                 scarce_tick=y["tick"], scarce_belief=y["belief_gap"], scarce_diff=y["p_minus_b"],
                                 scarce_neg_cash=y["neg_cash"], scarce_trades=y["trades"], ample_trades=x["trades"]))
    c = pd.DataFrame(rows)
    c.to_csv(f"{csv_dir}/cash_composition.csv", index=False, float_format="%.5g")
    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{Mixed-round mispricing by share of experienced traders, with ample and with scarce cash (tick measure, per cent)}\label{tab:cashcomp}",
         r"\small", r"\begin{tabular}{@{}c" + "rr" * k3 + "@{}}", r"\toprule",
         "Share of & " + " & ".join(rf"\multicolumn{{2}}{{c}}{{{LABEL[a]}}}" for a in assets3) + r" \\",
         "".join(rf"\cmidrule(lr){{{2 + 2 * i}-{3 + 2 * i}}}" for i in range(k3)),
         "experienced & " + " & ".join(["Ample & Scarce"] * k3) + r" \\", r"\midrule"]
    for share in (0.2, 0.5, 0.8):
        vals = []
        for a in assets3:
            x = c[(c["asset"] == a) & np.isclose(c["share_experienced"], share)]
            vals += [f2(float(x["ample_tick"].iloc[0])), f2(float(x["scarce_tick"].iloc[0]))] if len(x) else ["--", "--"]
        L.append(f"{share:.1f} & " + " & ".join(vals) + r" \\")
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Round 4, means over 200 sessions per cell. Ample cash is the default of 800 to 1,200 cents per trader; scarce cash is 100 to 300 cents. Shares are two to four per trader in both. "
          r"Sources: \texttt{g3\_composition} and \texttt{g5\_sensitivity} output files.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_cashcomp.tex", L)

    # ---------- sensitivity ----------
    spec2 = [("base", "Baseline", R1), ("riskNeutral", "All traders risk-neutral", R5), ("ticks09", "9 ticks per period", R5),
             ("ticks36", "36 ticks per period", R5), ("N6", "Six traders", R5)]
    rows = []
    for a in DETERMINISTIC:
        for key, lab, R in spec2:
            for rnd in (1, 4):
                g = R[(R["cell"] == f"{SHORT[a]}-{SHORT[a]}__{key}") & (R["round"] == rnd)]
                if g.empty:
                    continue
                s = mean_ci(g["signedPct"])
                rows.append(dict(asset=a, key=key, label=lab, round=rnd, tick=s["mean"], se=s["se"], n=s["n"], rd=mean_ci(g["RD"])["mean"]))
    s2 = pd.DataFrame(rows)
    s2.to_csv(f"{csv_dir}/sensitivity.csv", index=False, float_format="%.5g")
    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{Settings held fixed in the main text (tick measure, per cent)}\label{tab:sensitivity}",
         r"\small", r"\begin{tabular}{@{}l" + "rr" * 4 + "@{}}", r"\toprule",
         " & " + " & ".join(rf"\multicolumn{{2}}{{c}}{{{LABEL[a]}}}" for a in DETERMINISTIC) + r" \\",
         "".join(rf"\cmidrule(lr){{{2 + 2 * i}-{3 + 2 * i}}}" for i in range(4)),
         "Setting & " + " & ".join(["Round 1 & Mixed"] * 4) + r" \\", r"\midrule"]
    for key, lab, _ in spec2:
        vals = []
        for a in DETERMINISTIC:
            for rnd in (1, 4):
                x = s2[(s2["asset"] == a) & (s2["key"] == key) & (s2["round"] == rnd)]
                vals.append(f2(float(x["tick"].iloc[0])) if len(x) else "--")
        L.append(f"{lab} & " + " & ".join(vals) + r" \\")
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Means over 200 sessions per cell. The baseline has ten traders, of whom three are risk-averse, four risk-neutral and three risk-loving, and 18 ticks per period. "
          r"Sources: \texttt{g1\_table1} and \texttt{g5\_sensitivity} output files.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_sensitivity.tex", L)
    pd.set_option("display.width", 250)
    print(t[["asset", "key", "tick", "se", "belief_gap", "p_minus_b", "price_position", "trades", "neg_inv", "neg_cash"]].round(3).to_string())
    print(c.round(3).to_string())
    print(s2.pivot_table(index="key", columns=["asset", "round"], values="tick").round(2).to_string())


if __name__ == "__main__":
    main()
