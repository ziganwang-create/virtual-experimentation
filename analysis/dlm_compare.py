"""Compare the platform at the design of Dufwenberg, Lindqvist and Moore (2005) with their Table 2.

Human benchmark (their Table 2, p. 1735, means over ten sessions, rounds 1-4):
  normalized average price deviation  0.12, 0.14, 0.09, 0.08
  price amplitude                     0.81, 0.80, 0.59, 0.55
Definitions in their text (p. 1733-1734): the normalized average price deviation sums, over the ten
periods, the absolute deviation of the period's mean price from the fundamental value and divides by
the 24 shares outstanding; the amplitude is the highest minus the lowest period deviation of mean
price from fundamental value, divided by the initial fundamental value (100 cents).

Conversion used here (my reading; prices in dollars, so 0.12 x 24 = $2.88 summed over ten periods):
  mean absolute deviation per period = NAPD x 24 / 10 dollars
  RAD-equivalent = that / mean fundamental value ($0.55)
which gives 0.524, 0.611, 0.393, 0.349 for rounds 1 to 4.

Platform side: cells DLM_* and DLMe_* of grid G5 (T = 10, N = 6, Linear Declining, so the reference
value runs from 50 to 5 cents). For each session and round, from period volume-weighted mean prices:
  RAD = mean_t |P_t - FV_t| / mean_t FV_t        RD = mean_t (P_t - FV_t) / mean_t FV_t
  amplitude = (max_t (P_t - FV_t) - min_t (P_t - FV_t)) / FV_1

Usage: python dlm_compare.py <g5_periods_csv> <g5_rounds_csv> <out_csv> <out_tex>
"""
import sys

import numpy as np
import pandas as pd

from common import f2, write

DLM = {"napd": [0.12, 0.14, 0.09, 0.08], "amplitude": [0.81, 0.80, 0.59, 0.55]}
DLM["rad"] = [x * 24 / 10 / 0.55 for x in DLM["napd"]]


def main():
    periods_csv, rounds_csv, out_csv, out_tex = sys.argv[1:5]
    p = pd.read_csv(periods_csv)
    p = p[p["cell"].str.startswith("DLM")]
    rows = []
    for (cell, seed, rnd), g in p.groupby(["cell", "seed", "round"], sort=False):
        g = g.sort_values("period")
        fv = g["fv"].to_numpy(float)
        pr = g["vwap"].to_numpy(float)
        ok = np.isfinite(pr)
        if ok.sum() < 2:
            continue
        d = pr[ok] - fv[ok]
        rows.append(dict(cell=cell, seed=seed, round=rnd, rad=np.mean(np.abs(d)) / fv.mean(), rd=np.mean(d) / fv.mean(),
                         amplitude=(d.max() - d.min()) / fv[0], periods=int(ok.sum())))
    s = pd.DataFrame(rows)
    agg = s.groupby(["cell", "round"]).agg(sessions=("seed", "nunique"), rad=("rad", "mean"), rad_se=("rad", "sem"),
                                           rd=("rd", "mean"), amplitude=("amplitude", "mean"), amp_se=("amplitude", "sem")).reset_index()
    agg["endow"] = np.where(agg["cell"].str.startswith("DLMe"), "experiment's range", "platform default")
    agg["srr"] = agg["cell"].str.extract(r"srr(\d+)")[0].astype(int)
    agg["omega0"] = agg["cell"].str.extract(r"omega(\d+)")[0].astype(int) / 100
    agg.to_csv(out_csv, index=False, float_format="%.5g")
    # Pool the two replacement treatments, as DLM do. Replacement happens before round 4, so rounds 1 to 3
    # of the two treatments are the same 200 sessions (same seeds, same output): count them once.
    pool = s.assign(endow=np.where(s["cell"].str.startswith("DLMe"), "experiment's range", "platform default"),
                    omega0=s["cell"].str.extract(r"omega(\d+)")[0].astype(int) / 100,
                    srr=s["cell"].str.extract(r"srr(\d+)")[0].astype(int))
    pool = pool[(pool["round"] == 4) | (pool["srr"] == pool["srr"].min())]
    t = pool.groupby(["endow", "omega0", "round"]).agg(rad=("rad", "mean"), rd=("rd", "mean"), amplitude=("amplitude", "mean"),
                                                        n=("seed", "size")).reset_index()
    print(t.round(3).to_string())
    T = int(p["period"].max())
    short = pool[pool["periods"] < T]
    n_short = len(short)
    short_where = ", ".join(sorted({f"round {int(r)}" for r in short["round"]})) if n_short else ""
    print(f"session-rounds with a period without trades: {n_short} of {len(pool)} ({short_where}); by endowment: "
          f"{short.groupby('endow').size().to_dict()}")

    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{The platform at the design of \citet{dufwenberg2005} beside their human markets}\label{tab:dlm}",
         r"\small", r"\begin{tabular}{@{}llrrrrcrrrr@{}}", r"\toprule",
         r" & & \multicolumn{4}{c}{Mean absolute deviation / mean value} & & \multicolumn{4}{c}{Price amplitude} \\",
         r"\cmidrule(lr){3-6}\cmidrule(l){8-11}",
         r" & Round & 1 & 2 & 3 & 4 & & 1 & 2 & 3 & 4 \\", r"\midrule",
         "Human markets & & " + " & ".join(f2(x) for x in DLM["rad"]) + " & & " + " & ".join(f2(x) for x in DLM["amplitude"]) + r" \\",
         r"\addlinespace"]
    for endow in ("platform default", "experiment's range"):
        first = True
        for w in sorted(t["omega0"].unique(), reverse=True):
            x = t[(t["endow"] == endow) & np.isclose(t["omega0"], w)].set_index("round")
            if x.empty:
                continue
            lab = ("Platform, default endowments" if endow == "platform default" else "Platform, endowments in the experiment's range") if first else ""
            L.append(f"{lab} & $\\omega_0={w:.1f}$ & " + " & ".join(f2(float(x.loc[r, 'rad'])) for r in (1, 2, 3, 4)) + " & & "
                     + " & ".join(f2(float(x.loc[r, 'amplitude'])) for r in (1, 2, 3, 4)) + r" \\")
            first = False
        L.append(r"\addlinespace")
    L[-1] = r"\bottomrule"
    L += [r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Human markets: Table 2 of \citet{dufwenberg2005}, ten sessions, six traders, ten periods; the first panel converts their normalized average price deviation "
          r"(0.12, 0.14, 0.09, 0.08) into the mean absolute deviation of period mean prices over the mean fundamental value, on my reading that the measure is in dollars and divides by 24 shares. "
          r"Platform: ten periods, six traders, the \LD\ asset, two or four traders replaced before round 4. Rounds 1 to 3 are the same 200 sessions under both replacement treatments and are counted once; round 4 pools the two, 400 sessions. "
          + (rf"A period without a transaction is left out of a session's measures; this happens in {n_short} of the {len(pool):,} session-rounds behind the table, all in {short_where} with the experiment's endowments. " if n_short and set(short["endow"]) == {"experiment's range"} else
             (rf"A period without a transaction is left out of a session's measures ({n_short} of {len(pool):,} session-rounds). " if n_short else ""))
          + r"The self-weight starts at $\omega_0$ and rises by 0.1 per round played. "
          r"Default endowments are 800 to 1,200 cents and two to four shares; in the second block they are 100 to 300 cents and two to six shares, which is the range of the experiment on the platform's scale. "
          r"Source: \texttt{g5\_sensitivity\_periods.csv}.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(out_tex, L)


if __name__ == "__main__":
    main()
