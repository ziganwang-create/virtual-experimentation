"""Further tables.

  python tables_more.py composition <g3_rounds> <g3_decomp> <tex_dir> <csv_dir>
  python tables_more.py channels    <g4_rounds> <g4_decomp> <tex_dir> <csv_dir>
  python tables_more.py stochastic  <g1_decomp> <g4_decomp> <g1_rounds> <g4_rounds> <tex_dir> <csv_dir>
  python tables_more.py llm         <g1_rounds> <v7_tables_csv> <tex_dir> <csv_dir>
"""
import sys

import numpy as np
import pandas as pd

from common import ASSETS, DETERMINISTIC, LABEL, SHORT, V7_BLOCK, ci, f2, load_rounds, mean_ci, write
from tables_g1 import MIXED_ROUND, v7_round, v7_row_key


def composition(rounds_csv, decomp_csv, tex_dir, csv_dir):
    d = load_rounds(rounds_csv)
    dec = pd.read_csv(decomp_csv)
    d = d[d["round"] == 4]
    dec = dec[dec["round"] == 4]
    rows = []
    for a in ASSETS:
        for srr, g in d[d["asset"] == a].groupby("srr"):
            s = mean_ci(g["signedPct"])
            x = dec[dec["cell"].isin(g["cell"].unique())]
            rows.append(dict(asset=a, srr=srr, share_experienced=round(1 - srr, 2), tick=s["mean"], se=s["se"], lo=s["lo"], hi=s["hi"],
                             n=s["n"], rd=mean_ci(g["RD"])["mean"], pred_gap=x["pred_gap"].mean(), belief_gap=x["belief_gap"].mean(),
                             p_minus_b=x["p_minus_b"].mean(), price_position=x["price_position"].mean() if "price_position" in x else np.nan,
                             median=float(np.median(g["signedPct"].dropna()))))
    t = pd.DataFrame(rows)
    # thresholds: smallest share of experienced traders at which |tick| is at most half its all-novice value
    thr = []
    for a in DETERMINISTIC:
        x = t[t["asset"] == a].sort_values("share_experienced")
        base = float(x[x["share_experienced"] == 0]["tick"].iloc[0])
        ok = x[np.abs(x["tick"]) <= 0.5 * abs(base)]
        thr.append(dict(asset=a, all_novice=base, all_experienced=float(x[x["share_experienced"] == 1]["tick"].iloc[0]),
                        threshold_half=float(ok["share_experienced"].min()) if len(ok) else np.nan,
                        peak_share=float(x.loc[x["tick"].abs().idxmax(), "share_experienced"]),
                        peak_value=float(x.loc[x["tick"].abs().idxmax(), "tick"])))
    thr = pd.DataFrame(thr)
    t.to_csv(f"{csv_dir}/composition.csv", index=False, float_format="%.5g")
    thr.to_csv(f"{csv_dir}/composition_thresholds.csv", index=False, float_format="%.5g")
    print(thr.to_string())

    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{Mispricing in the test round by share of experienced traders (per cent)}\label{tab:composition}",
         r"\footnotesize", r"\begin{tabular}{@{}c" + "rrr" * 4 + "@{}}", r"\toprule",
         "Share of & " + " & ".join(rf"\multicolumn{{3}}{{c}}{{{LABEL[a]}}}" for a in DETERMINISTIC) + r" \\",
         "".join(rf"\cmidrule(lr){{{2 + 3 * i}-{4 + 3 * i}}}" for i in range(4)),
         "experienced & " + " & ".join(["Price & Belief & Diff."] * 4) + r" \\", r"\midrule"]
    for sh in sorted(t["share_experienced"].unique()):
        vals = []
        for a in DETERMINISTIC:
            x = t[(t["asset"] == a) & np.isclose(t["share_experienced"], sh)].iloc[0]
            vals += [f2(x["tick"]), f2(x["belief_gap"]), f2(x["p_minus_b"])]
        L.append(f"{sh:.1f} & " + " & ".join(vals) + r" \\")
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Round 4 of 200 sessions per row and asset; traders with experience have played three rounds of the same asset ($\omega=0.9$), the others none ($\omega=0.6$). "
          r"``Price'' is the tick measure; ``Belief'' is the logged mean posterior against the reference value; ``Diff.'' is the period average of price minus mean belief. "
          r"Standard errors of the price column are at most "
          + f2(float(t[t['asset'].isin(DETERMINISTIC)]['se'].max())) + r". Source: \texttt{g3\_composition\_rounds.csv}.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_composition.tex", L)


def channels(rounds_csv, decomp_csv, tex_dir, csv_dir):
    d = load_rounds(rounds_csv)
    dec = pd.read_csv(decomp_csv)
    spec = [
        ("omega_asCoded__sigma_asCoded", "Baseline"),
        ("omega_off__sigma_asCoded", r"Self-weight fixed at 0.6, noise schedule kept"),
        ("omega_asCoded__sigma_off", r"Noise fixed at 5, self-weight schedule kept"),
        ("omega_off__sigma_off", "Both schedules off"),
        ("nocomm", "No peer messages"),
        ("omegaFixed100", r"Self-weight 1 for all (placebo)"),
        ("reserve", "Resting orders reserved"),
        ("nonoise", "No valuation noise"),
    ]
    rows = []
    for a in ASSETS:
        for key, lab in spec:
            cell = f"{SHORT[a]}-{SHORT[a]}__{key}"
            g = d[d["cell"] == cell]
            x = dec[dec["cell"] == cell]
            for rnd in (1, 2, 3, 4):
                gg = g[g["round"] == rnd]
                if gg.empty:
                    continue
                s = mean_ci(gg["signedPct"])
                xx = x[x["round"] == rnd]
                rows.append(dict(asset=a, key=key, label=lab, round=rnd, tick=s["mean"], se=s["se"], n=s["n"],
                                 rd=mean_ci(gg["RD"])["mean"], trades=gg["nTrades"].mean(), unpriced=gg["nUnpriced"].mean(),
                                 trade_only=mean_ci(gg["tradeSignedPct"])["mean"], stale_share=gg["staleShare"].mean(),
                                 belief_gap=xx["belief_gap"].mean(), p_minus_b=xx["p_minus_b"].mean(),
                                 neg_inv_share=(gg["negInvAgentTicks"] / gg["agentTicks"]).mean(),
                                 rejects=gg["reservationRejects"].mean() if "reservationRejects" in gg else np.nan))
    t = pd.DataFrame(rows)
    t.to_csv(f"{csv_dir}/channels.csv", index=False, float_format="%.5g")
    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{Switching channels off: the tick measure by round (per cent)}\label{tab:channels}",
         r"\footnotesize", r"\begin{tabular}{@{}l" + "rrr" * 4 + "@{}}", r"\toprule",
         " & " + " & ".join(rf"\multicolumn{{3}}{{c}}{{{LABEL[a]}}}" for a in DETERMINISTIC) + r" \\",
         "".join(rf"\cmidrule(lr){{{2 + 3 * i}-{4 + 3 * i}}}" for i in range(4)),
         "Variant & " + " & ".join(["R1 & R3 & R4"] * 4) + r" \\", r"\midrule"]
    for key, lab in spec:
        vals = []
        for a in DETERMINISTIC:
            for rnd in (1, 3, 4):
                x = t[(t["asset"] == a) & (t["key"] == key) & (t["round"] == rnd)]
                vals.append(f2(float(x["tick"].iloc[0])) if len(x) and np.isfinite(x["tick"].iloc[0]) else "--")
        L.append(f"{lab} & " + " & ".join(vals) + r" \\")
    det = t[t["asset"].isin(DETERMINISTIC)]
    nn = det[det["key"] == "nonoise"]
    bb = det[det["key"] == "omega_asCoded__sigma_asCoded"]
    n4 = nn[nn["round"] == 4].set_index("asset")
    stale = ", ".join(f"{100 * float(n4.loc[a, 'stale_share']):.0f}" for a in DETERMINISTIC)
    tonly = ", ".join(f2(float(n4.loc[a, "trade_only"]), 1) for a in DETERMINISTIC)
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Means over 200 sessions per cell; R4 is the mixed round. Each variant changes one thing in the runner and leaves the engine files untouched. "
          r"With no valuation noise the traders of a group hold nearly the same belief (the reports they exchange still carry a jitter of one per cent) and trade little: in the four markets of the table, on average "
          + f"{float(nn['trades'].mean()):,.0f}" + r" transactions per round against "
          + f"{float(bb['trades'].mean()):,.0f}"
          + r" at the baseline. The tick measure of that row is then mostly old prices against a moving reference value: in round 4 the share of ticks whose price dates from an earlier period is "
          + stale + r" per cent in the four markets, in the order of the columns, and the same measure over transactions only is " + tonly
          + r" per cent. Source: \texttt{g4\_channels\_rounds.csv}.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_channels.tex", L)
    # dose-response in omega (round 1) for the text
    om = d[d["cell"].str.contains("omegaFixed") & (d["round"] == 1)].groupby(["asset", "omegaFixed"])["signedPct"].agg(["mean", "sem", "count"]).reset_index()
    om.to_csv(f"{csv_dir}/omega_dose.csv", index=False, float_format="%.5g")
    print(t[t["round"].isin([1, 4])].pivot_table(index=["key"], columns=["asset", "round"], values="tick").round(2).to_string())


def stochastic(g1_decomp, g4_decomp, g1_rounds, g4_rounds, tex_dir, csv_dir):
    a_dec = pd.read_csv(g1_decomp)
    b_dec = pd.read_csv(g4_decomp)
    a_r = load_rounds(g1_rounds)
    b_r = load_rounds(g4_rounds)
    rows = []
    for a in ("randomWalk", "jumpCrash"):
        for lab, dec, rr, cell in (("As coded", a_dec, a_r, f"{SHORT[a]}-{SHORT[a]}__base"),
                                   ("Model value follows the reference value", b_dec, b_r, f"{SHORT[a]}-{SHORT[a]}__fvObserved")):
            x = dec[dec["cell"] == cell]
            g = rr[rr["cell"] == cell]
            for rnd in (1, 4):
                xx = x[x["round"] == rnd]
                gg = g[g["round"] == rnd]
                if gg.empty:
                    continue
                s = mean_ci(gg["signedPct"])
                v = np.sort(gg["signedPct"].dropna().to_numpy())
                rows.append(dict(asset=a, variant=lab, round=rnd, n=s["n"], tick_mean=s["mean"], tick_se=s["se"],
                                 n_pos=int((gg["signedPct"] > 0).sum()),
                                 over_p_mean=mean_ci(gg["signedPctOverP"])["mean"], trade_only_mean=mean_ci(gg["tradeSignedPct"])["mean"],
                                 # how much of the mean is carried by the ten sessions with the largest values
                                 top10_share_of_sum=float(v[-10:].sum() / v.sum()) if v.sum() != 0 else np.nan,
                                 mean_without_top10=float(v[:-10].mean()), tick_max=float(v[-1]),
                                 tick_median=float(np.median(gg["signedPct"].dropna())),
                                 tick_p05=float(np.percentile(gg["signedPct"].dropna(), 5)), tick_p95=float(np.percentile(gg["signedPct"].dropna(), 95)),
                                 share_pos=float((gg["signedPct"] > 0).mean()), rd=mean_ci(gg["RD"])["mean"], rad=mean_ci(gg["RAD"])["mean"],
                                 model_gap=xx["model_gap"].mean(), belief_minus_model=(xx["belief_gap"] - xx["model_gap"]).mean(),
                                 p_minus_b=xx["p_minus_b"].mean()))
    t = pd.DataFrame(rows)
    t.to_csv(f"{csv_dir}/stochastic.csv", index=False, float_format="%.5g")
    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{The two stochastic assets: what the mispricing is made of (per cent)}\label{tab:stochastic}",
         r"\footnotesize", r"\begin{tabular}{@{}llcrrrrrrr@{}}", r"\toprule",
         r" & & & \multicolumn{3}{c}{Tick measure} & Model value & Belief & Price & \\", r"\cmidrule(lr){4-6}",
         r"Asset & Variant & Round & mean & median & sessions $>0$ & minus FV & minus model & minus belief & $\RAD$ \\", r"\midrule"]
    for a in ("randomWalk", "jumpCrash"):
        first = True
        for _, x in t[t["asset"] == a].iterrows():
            L.append(f"{LABEL[a] if first else ''} & {x['variant']} & {int(x['round'])} & {f2(x['tick_mean'], 1)} & {f2(x['tick_median'], 1)} & {int(x['n_pos'])} & "
                     f"{f2(x['model_gap'], 1)} & {f2(x['belief_minus_model'], 1)} & {f2(x['p_minus_b'], 1)} & {f2(x['rad'], 1)}" + r" \\")
            first = False
        L.append(r"\addlinespace")
    L[-1] = r"\bottomrule"
    L += [r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item 200 sessions per row; ``sessions $>0$'' counts those with a positive tick measure. The three gap columns are period averages divided by the reference value and add up to the average price gap. "
          r"In the variant the traders' model value is replaced by the reference value of the current period; nothing else changes. "
          r"Sources: \texttt{g1\_table1} and \texttt{g4\_channels} output files.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_stochastic.tex", L)
    print(t.round(2).to_string())


def llm(g1_rounds, v7_csv, tex_dir, csv_dir):
    d = load_rounds(g1_rounds)
    v7 = pd.read_csv(v7_csv)
    v7 = v7[v7["table"].isin([2, 3])].copy()
    v7["key"] = v7["row"].map(v7_row_key)
    v7["round"] = [v7_round(c, k) for c, k in zip(v7["col"], v7["key"])]
    inv = {f"{V7_BLOCK[a]} - {V7_BLOCK[a]}": a for a in ASSETS}
    rows = []
    for _, r in v7.iterrows():
        a = inv.get(r["block"])
        if a is None or pd.isna(r["value"]):
            continue
        cell = f"{SHORT[a]}-{SHORT[a]}__{r['key']}"
        g = d[(d["cell"] == cell) & (d["round"] == r["round"])]["signedPct"].dropna().to_numpy()
        if len(g) == 0:
            continue
        rows.append(dict(plan="II" if r["table"] == 2 else "III", asset=a, key=r["key"], round=int(r["round"]), llm=r["value"],
                         plan1_mean=g.mean(), plan1_sd=g.std(ddof=1), p05=np.percentile(g, 5), p95=np.percentile(g, 95),
                         rank=float((g < r["value"]).mean()), inside=bool(np.percentile(g, 5) <= r["value"] <= np.percentile(g, 95)),
                         same_sign=bool(np.sign(r["value"]) == np.sign(g.mean())) if abs(g.mean()) > 0.5 else None))
    t = pd.DataFrame(rows)
    t.to_csv(f"{csv_dir}/llm_vs_plan1.csv", index=False, float_format="%.6g")
    summ = t.groupby(["plan", "asset"]).agg(cells=("inside", "size"), inside=("inside", "sum")).reset_index()
    summ["share"] = summ["inside"] / summ["cells"]
    summ.to_csv(f"{csv_dir}/llm_vs_plan1_summary.csv", index=False, float_format="%.4g")
    print(summ.to_string())

    L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
         r"\caption{Single language-model sessions of April 2026 beside the distribution of formula-defined sessions (tick measure, per cent)}\label{tab:llm}",
         r"\footnotesize", r"\begin{tabular}{@{}llrrrr@{}}", r"\toprule",
         r"Asset & Traders & Round 1 & Round 2 & Round 3 & Mixed round \\", r"\midrule"]
    for a in ASSETS:
        cell = f"{SHORT[a]}-{SHORT[a]}__base"
        g = d[d["cell"] == cell]
        big = a in ("randomWalk", "jumpCrash")
        dg = 1
        m = [f2(g[g["round"] == r]["signedPct"].mean(), dg) for r in (1, 2, 3, 4)]
        rng = [r"{\tiny " + ci(np.percentile(g[g["round"] == r]["signedPct"].dropna(), 5), np.percentile(g[g["round"] == r]["signedPct"].dropna(), 95), 1) + "}" for r in (1, 2, 3, 4)]
        L.append(f"{LABEL[a]} & Formula-defined, mean of 200 & " + " & ".join(m) + r" \\*")
        L.append(r" & \quad 5th to 95th percentile & " + " & ".join(rng) + r" \\*")
        for plan in ("II", "III"):
            x = t[(t["plan"] == plan) & (t["asset"] == a) & (t["key"] == "base")].set_index("round")
            vals = []
            for r in (1, 2, 3, 4):
                if r in x.index:
                    mark = "" if x.loc[r, "inside"] else r"$^{\dagger}$"
                    vals.append(f2(float(x.loc[r, "llm"]), 1) + mark)
                else:
                    vals.append("--")
            L.append(f" & Plan {plan}, one session & " + " & ".join(vals) + r" \\")
        L.append(r"\addlinespace")
    L[-1] = r"\bottomrule"
    tot = t.groupby("plan")["inside"].agg(["sum", "size"])
    note = "; ".join(f"Plan {p}: {int(tot.loc[p, 'sum'])} of {int(tot.loc[p, 'size'])}" for p in tot.index)
    det = t[t["asset"].isin(DETERMINISTIC)].groupby("plan")["inside"].agg(["sum", "size"])
    note_det = "; ".join(f"Plan {p}: {int(det.loc[p, 'sum'])} of {int(det.loc[p, 'size'])}" for p in det.index)
    L += [r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Baseline cell of each asset. The language-model rows are the single sessions reported in Tables 2 and 3 of version 7; a dagger marks a value outside the 5th to 95th percentile range of the formula-defined sessions. "
          rf"Over all cells and rounds of those two tables, the number of single-session values inside that range is: {note}; for the four deterministic assets: {note_det}. "
          r"The settings of each single session are known only from the row labels of version 7; the comparison takes them at their word. "
          r"Sources: \texttt{g1\_table1\_rounds.csv} and \texttt{data/v7\_tables.csv}.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    write(f"{tex_dir}/tab_llm.tex", L)


def main():
    cmd = sys.argv[1]
    if cmd == "composition":
        composition(*sys.argv[2:6])
    elif cmd == "channels":
        channels(*sys.argv[2:6])
    elif cmd == "stochastic":
        stochastic(*sys.argv[2:8])
    elif cmd == "llm":
        llm(*sys.argv[2:6])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
