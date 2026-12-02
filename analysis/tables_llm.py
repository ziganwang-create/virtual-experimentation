"""Tables and summaries for the sessions with language-model traders.

Inputs (session files of replication/batch_llm.js, read directly; and the CSV of batch_markets.js):
  l0_menu_random    the coded menu with a chooser that picks uniformly at random
  l0m_menu_matched  the coded menu with a chooser that has the model's shares of bid, ask and hold (optional)
  l1_coded          Plan III and Plan II as coded, six assets
  l2_free_nano, l2_free_mini, l2_free_full, l2_free_plain
                    the free-price arm on the three payoff-consistent markets
  m1_markets        formula traders (Plan I) on the same three markets

Outputs:
  tab_llmcoded.tex    the coded arm against the two choosers, by asset
  tab_llmfree.tex     the free-price arm by market, trader and round
  llm_coded_summary.csv, llm_coded_tests.csv, llm_free_summary.csv, llm_free_tests.csv,
  llm_flags.csv, llm_shares.csv (shares of bid/ask/hold by plan, asset and round: the input of L0m)

The session is the unit. Intervals are 95 per cent t intervals over sessions. Contrasts between cells
are paired by seed on the seeds the cells share. A statistic that needs trades is computed over the
sessions that have them. Sessions in which more than five per cent of the requests gave no decision
are flagged (llm_flags.csv).

Usage: python tables_llm.py <llm_out_dir> <g1_rounds_csv> <tex_dir> <csv_dir>
"""
import os
import sys

import numpy as np
import pandas as pd
from scipy import stats

from common import ASSETS, LABEL, SHORT, f2, write
from llm_io import load_grid

FREE = [("nano", r"\texttt{gpt-5.4-nano}"), ("mini", r"\texttt{gpt-5.4-mini}"), ("full", r"\texttt{gpt-5.4}")]
MARKETS = [("falling", "Falling (100 to 5)"), ("flat", "Flat (50)"), ("rising", "Rising (5 to 100)")]
PCT_FREE = ["valueRD", "valueAbsRD", "valueGap", "valueShareExact", "valueShareFar", "valueRDNovice", "valueRDVet", "valueShareFarNovice",
            "valueShareFarVet", "valueDispersion", "quoteMidRD", "bidRD", "askRD", "RD", "RAD", "tradeSignedPct", "signedPct"]
PCT_CODED = ["RD", "RAD", "tradeSignedPct", "signedPct", "orderBidGap", "orderAskGap"]
FLAG_SHARE = 0.05
MARGIN = 2.0   # percentage points of the mean fundamental value; fixed in BRIEF_LLM.md


def tci(x):
    x = np.asarray(pd.to_numeric(pd.Series(x), errors="coerce").dropna(), dtype=float)
    n = len(x)
    if n == 0:
        return dict(n=0, mean=np.nan, sd=np.nan, se=np.nan, lo=np.nan, hi=np.nan)
    m = float(x.mean())
    if n == 1:
        return dict(n=1, mean=m, sd=np.nan, se=np.nan, lo=np.nan, hi=np.nan)
    sd = float(x.std(ddof=1))
    se = sd / np.sqrt(n)
    h = float(stats.t.ppf(0.975, n - 1)) * se
    return dict(n=n, mean=m, sd=sd, se=se, lo=m - h, hi=m + h)


def paired(a, b):
    """a - b over the common index; t interval of the mean difference."""
    j = pd.concat([a.rename("a"), b.rename("b")], axis=1, join="inner").dropna()
    s = tci(j["a"] - j["b"])
    s["t"] = s["mean"] / s["se"] if s["se"] and np.isfinite(s["se"]) and s["se"] > 0 else np.nan
    return s


def with_ci(s, digits=1):
    if s["n"] == 0 or not np.isfinite(s["mean"]):
        return "--"
    if not np.isfinite(s.get("lo", np.nan)):
        return f2(s["mean"], digits)
    return f2(s["mean"], digits) + r" {\scriptsize [" + f2(s["lo"], digits) + ", " + f2(s["hi"], digits) + "]}"


def pct(d, cols):
    d = d.copy()
    for c in cols:
        if c in d.columns:
            d[c] = 100.0 * pd.to_numeric(d[c], errors="coerce")
    return d


def flags(d, grid):
    g = d.groupby(["cell", "seed"]).agg(calls=("llmCalls", "sum"), unusable=("llmUnusable", "sum"), errors=("llmErrors", "sum"),
                                        truncated=("llmTruncated", "sum")).reset_index()
    g["share"] = g["unusable"] / g["calls"]
    g["flagged"] = g["share"] > FLAG_SHARE
    g.insert(0, "grid", grid)
    return g


def main():
    out_dir, g1_csv, tex_dir, csv_dir = sys.argv[1:5]
    l0, _, _ = load_grid(out_dir, "l0_menu_random")
    l0m, _, _ = load_grid(out_dir, "l0m_menu_matched")
    l1, _, _ = load_grid(out_dir, "l1_coded")
    free = {t: load_grid(out_dir, f"l2_free_{t}")[0] for t in ("nano", "mini", "full", "plain")}
    m1p = f"{out_dir}/m1_markets/m1_markets_rounds.csv"
    m1 = pd.read_csv(m1p) if os.path.exists(m1p) else pd.DataFrame()
    g1 = pd.read_csv(g1_csv) if os.path.exists(g1_csv) else pd.DataFrame()

    fl = [flags(l1, "l1_coded")] if len(l1) else []
    fl += [flags(free[t], f"l2_free_{t}") for t in free if len(free[t])]
    fl = pd.concat(fl, ignore_index=True) if fl else pd.DataFrame(columns=["grid", "cell", "seed", "calls", "unusable", "errors", "truncated", "share", "flagged"])
    fl.to_csv(f"{csv_dir}/llm_flags.csv", index=False, float_format="%.5g")
    if len(fl):
        print(f"language-model sessions: {len(fl)}; requests: {int(fl['calls'].sum())}; without a decision: {int(fl['unusable'].sum())} "
              f"(provider gave no answer: {int(fl['errors'].sum())}); cut off by the output limit: {int(fl['truncated'].sum())}; flagged sessions: {int(fl['flagged'].sum())}")

    # ================================================================== the coded arm
    if len(l1):
        l1 = pct(l1, PCT_CODED)
        l1["asset_s"] = l1["cell"].str[:2]
        l1["plan_s"] = np.where(l1["cell"].str.endswith("__codedII"), "II", "III")
        for c in ("actBid", "actAsk1", "actHold"):
            l1[c + "_share"] = l1[c] / l1["llmCalls"]
        # shares of the model's choices by plan, asset and round: the input of the matched chooser
        sh = l1.groupby(["plan_s", "asset_s", "round"]).agg(bid=("actBid", "sum"), ask=("actAsk1", "sum"), hold=("actHold", "sum"),
                                                              other=("actBuyNow", "sum"), calls=("llmCalls", "sum"), sessions=("seed", "nunique")).reset_index()
        sh["bid_share"] = sh["bid"] / sh["calls"]
        sh["ask_share"] = sh["ask"] / sh["calls"]
        sh.to_csv(f"{csv_dir}/llm_shares.csv", index=False, float_format="%.6g")

    bench = {}
    for key, d in (("random", l0), ("matched", l0m)):
        if len(d):
            d = pct(d, PCT_CODED)
            d["asset_s"] = d["cell"].str[:2]
            d["plan_s"] = np.where(d["cell"].str.contains("II") & ~d["cell"].str.contains("III"), "II", "III") if key == "matched" else "any"
            bench[key] = d
    planI = pd.DataFrame()
    if len(g1):
        planI = pct(g1[g1["cell"].str.endswith("__base")], PCT_CODED)
        planI["asset_s"] = planI["cell"].str[:2]

    crow, ctest = [], []
    if len(l1):
        meas = ["RD", "tradeSignedPct", "RAD", "nTrades", "nPeriodsWithTrades", "actBid", "actAsk1", "actHold", "ordersInvalid", "orderBidGap",
                "orderAskGap", "tradesRestingBid", "tradesRestingAsk", "llmUnusable"]
        for plan in ("III", "II"):
            for a in ASSETS + ["all"]:
                x = l1[l1["plan_s"] == plan] if a == "all" else l1[(l1["plan_s"] == plan) & (l1["asset_s"] == SHORT[a])]
                for rnd in (0, 1, 2, 3, 4):       # 0 = mean over the four rounds of a session
                    y = x if rnd == 0 else x[x["round"] == rnd]
                    if y.empty:
                        continue
                    by = y.groupby(["cell", "seed"])
                    rec = dict(source="coded" + plan, asset=a, round=rnd, sessions=by.ngroups)
                    for m in meas:
                        rec.update({m + k: v for k, v in zip(("", "_lo", "_hi", "_sd", "_n"), (lambda s: (s["mean"], s["lo"], s["hi"], s["sd"], s["n"]))(tci(by[m].mean())))})
                    rec["bid_share"] = float(y["actBid"].sum() / y["llmCalls"].sum())
                    rec["ask_share"] = float(y["actAsk1"].sum() / y["llmCalls"].sum())
                    rec["hold_share"] = float(y["actHold"].sum() / y["llmCalls"].sum())
                    crow.append(rec)
                    # paired by seed against each chooser (session means; cells pooled for "all")
                    for key, d in bench.items():
                        z = d if a == "all" else d[d["asset_s"] == SHORT[a]]
                        if key == "matched":
                            z = z[z["plan_s"] == plan]
                        z = z if rnd == 0 else z[z["round"] == rnd]
                        if z.empty:
                            continue
                        for m in ("RD", "tradeSignedPct"):
                            s = paired(y.groupby(["asset_s", "seed"])[m].mean(), z.groupby(["asset_s", "seed"])[m].mean())
                            ctest.append(dict(test=f"coded minus {key} chooser, paired by seed", plan=plan, asset=a, round=rnd, measure=m,
                                              diff=s["mean"], se=s["se"], lo=s["lo"], hi=s["hi"], t=s["t"], n=s["n"]))
            # round 3 minus round 1 within session
            for a in ASSETS:
                w = l1[(l1["plan_s"] == plan) & (l1["asset_s"] == SHORT[a])].pivot(index="seed", columns="round", values="RD")
                if 1 in w and 3 in w:
                    s = paired(w[3], w[1])
                    ctest.append(dict(test="round 3 minus round 1, paired by session", plan=plan, asset=a, round=3, measure="RD",
                                      diff=s["mean"], se=s["se"], lo=s["lo"], hi=s["hi"], t=s["t"], n=s["n"]))
        # plan II minus plan III, paired by seed
        for a in ASSETS + ["all"]:
            x = l1 if a == "all" else l1[l1["asset_s"] == SHORT[a]]
            s = paired(x[x["plan_s"] == "II"].groupby(["asset_s", "seed"])["RD"].mean(), x[x["plan_s"] == "III"].groupby(["asset_s", "seed"])["RD"].mean())
            ctest.append(dict(test="Plan II minus Plan III, paired by seed", plan="II-III", asset=a, round=0, measure="RD", diff=s["mean"], se=s["se"],
                              lo=s["lo"], hi=s["hi"], t=s["t"], n=s["n"]))
    for key, d in list(bench.items()) + ([("planI", planI)] if len(planI) else []):
        for a in ASSETS + ["all"]:
            x = d if a == "all" else d[d["asset_s"] == SHORT[a]]
            plans = sorted(x["plan_s"].unique()) if "plan_s" in x.columns else ["any"]
            for plan in plans:
                xx = x[x["plan_s"] == plan] if "plan_s" in x.columns else x
                for rnd in (0, 1, 2, 3, 4):
                    y = xx if rnd == 0 else xx[xx["round"] == rnd]
                    if y.empty:
                        continue
                    by = y.groupby(["cell", "seed"])
                    rec = dict(source=key if plan == "any" else key + plan, asset=a, round=rnd, sessions=by.ngroups)
                    for m in ("RD", "tradeSignedPct", "RAD", "nTrades"):
                        if m in y.columns:
                            s = tci(by[m].mean())
                            rec.update({m: s["mean"], m + "_lo": s["lo"], m + "_hi": s["hi"], m + "_sd": s["sd"], m + "_n": s["n"]})
                    crow.append(rec)
    cs = pd.DataFrame(crow)
    cs.to_csv(f"{csv_dir}/llm_coded_summary.csv", index=False, float_format="%.5g")
    pd.DataFrame(ctest).to_csv(f"{csv_dir}/llm_coded_tests.csv", index=False, float_format="%.5g")

    if len(l1):
        def val(source, a, col, rnd=0):
            x = cs[(cs["source"] == source) & (cs["asset"] == a) & (cs["round"] == rnd)]
            return x.iloc[0] if len(x) else None
        have_matched = "matched" in bench
        cols = ["Bids", "Asks", r"$\RD$", "Matched"] if have_matched else ["Bids", "Asks", r"$\RD$"]
        k = len(cols)
        L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
             r"\caption{Language-model traders under the platform's own menu (means over the four rounds of a session)}\label{tab:llmcoded}",
             r"\footnotesize", r"\begin{tabular}{@{}l" + "r" * k + "r" * k + "rr@{}}", r"\toprule",
             rf" & \multicolumn{{{k}}}{{c}}{{Plan III}} & \multicolumn{{{k}}}{{c}}{{Plan II}} & Random & Formula \\",
             rf"\cmidrule(lr){{2-{1 + k}}}\cmidrule(lr){{{2 + k}-{1 + 2 * k}}}",
             "Asset & " + " & ".join(cols) + " & " + " & ".join(cols) + r" & chooser & traders \\", r"\midrule"]
        for a in ASSETS + ["all"]:
            cells = []
            for plan in ("III", "II"):
                r = val("coded" + plan, a, "RD")
                if r is None:
                    cells += ["--"] * k
                    continue
                cells += [f"{100 * r['bid_share']:.0f}", f"{100 * r['ask_share']:.0f}", with_ci(dict(n=r["RD_n"], mean=r["RD"], lo=r["RD_lo"], hi=r["RD_hi"]), 1)]
                if have_matched:
                    q = val("matched" + plan, a, "RD")
                    cells.append(f2(q["RD"], 1) if q is not None else "--")
            q = val("random", a, "RD")
            cells.append(f2(q["RD"], 1) if q is not None else "--")
            q = val("planI", a, "RD")
            cells.append(f2(q["RD"], 1) if q is not None else "--")
            if a == "all":
                L.append(r"\addlinespace")
            L.append(f"{'All six' if a == 'all' else LABEL[a]} & " + " & ".join(cells) + r" \\")
        n1 = int(l1.groupby("cell")["seed"].nunique().min())
        L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
              rf"\item {n1} sessions per asset and plan, every decision the model's (\texttt{{gpt-5.4-nano}}), with the prompts, parser and order rule of the platform. "
              r"``Bids'' and ``Asks'' are the percentages of the 800 decisions of a session that were a bid or an ask; the rest were holds. "
              r"$\RD$ is computed over the periods with a trade and averaged over the four rounds; brackets are 95 per cent $t$ intervals over sessions. "
              + (r"``Matched'' is the platform's menu with a chooser that picks at random with the model's shares of bid, ask and hold in the same plan, asset and round (200 sessions). " if have_matched else "")
              + r"``Random chooser'' picks uniformly among the actions offered (200 sessions). ``Formula traders'' are the Plan~I sessions of Table~\ref{tab:baseline}. "
              r"In the \RW\ and \JC\ markets the platform shows experienced traders the value path of the current round in place of their history. "
              r"Sources: \texttt{l1\_coded}, \texttt{l0\_menu\_random}" + (r", \texttt{l0m\_menu\_matched}" if have_matched else "") + r" and \texttt{g1\_table1} output files.",
              r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
        write(f"{tex_dir}/tab_llmcoded.tex", L)

    # ================================================================== the free arm
    frow, ftest = [], []
    meas = ["valueRD", "valueAbsRD", "valueShareExact", "valueShareFar", "valueDispersion", "valueRDNovice", "valueRDVet", "valueShareFarNovice",
            "valueShareFarVet", "quoteMidRD", "bidRD", "askRD", "actBuy", "actSell", "actHold", "nTrades", "nPeriodsWithTrades", "periodsBothQuotes",
            "RD", "tradeSignedPct", "llmUnusable", "llmTruncated", "ordersInvalid"]
    fr = {}
    for tag in free:
        d = free[tag]
        if not len(d):
            continue
        d = pct(d, PCT_FREE)
        fr[tag] = d
        for mk, _ in MARKETS:
            x = d[d["market"] == mk]
            for rnd in (1, 2, 3, 4):
                y = x[x["round"] == rnd]
                if y.empty:
                    continue
                rec = dict(tag=tag, model=y["model"].iloc[0], market=mk, round=rnd, sessions=y["seed"].nunique(), sessions_with_trades=int((y["nTrades"] > 0).sum()))
                for m in meas:
                    if m in y.columns:
                        s = tci(y[m])
                        rec.update({m: s["mean"], m + "_lo": s["lo"], m + "_hi": s["hi"], m + "_sd": s["sd"], m + "_n": s["n"]})
                rec["value_inside_margin"] = bool(np.isfinite(rec.get("valueRD_lo", np.nan)) and rec["valueRD_lo"] > -MARGIN and rec["valueRD_hi"] < MARGIN)
                frow.append(rec)
            # round 3 minus round 1, paired by session; experienced minus new in round 4, paired by session
            w = x.pivot(index="seed", columns="round", values="valueRD")
            if 1 in w and 3 in w:
                s = paired(w[3], w[1])
                ftest.append(dict(test="stated value, round 3 minus round 1", tag=tag, market=mk, diff=s["mean"], se=s["se"], lo=s["lo"], hi=s["hi"], t=s["t"], n=s["n"]))
            w = x.pivot(index="seed", columns="round", values="valueShareFar")
            if 1 in w and 3 in w:
                s = paired(w[3], w[1])
                ftest.append(dict(test="share of far values, round 3 minus round 1", tag=tag, market=mk, diff=s["mean"], se=s["se"], lo=s["lo"], hi=s["hi"], t=s["t"], n=s["n"]))
            y4 = x[x["round"] == 4].set_index("seed")
            if len(y4):
                s = paired(y4["valueRDVet"], y4["valueRDNovice"])
                ftest.append(dict(test="stated value in round 4, experienced minus new", tag=tag, market=mk, diff=s["mean"], se=s["se"], lo=s["lo"], hi=s["hi"], t=s["t"], n=s["n"]))
        # rising minus falling, paired by seed (round 1)
        w = d[d["round"] == 1].pivot(index="seed", columns="market", values="valueRD")
        if "rising" in w and "falling" in w:
            s = paired(w["falling"], w["rising"])
            ftest.append(dict(test="stated value in round 1, falling minus rising market", tag=tag, market="falling-rising", diff=s["mean"], se=s["se"], lo=s["lo"], hi=s["hi"], t=s["t"], n=s["n"]))
    if len(m1):
        mm = pct(m1, ["RD", "RAD", "signedPct", "tradeSignedPct"])
        for mk, _ in MARKETS:
            for rnd in (1, 2, 3, 4):
                y = mm[(mm["market"] == mk) & (mm["round"] == rnd)]
                if y.empty:
                    continue
                s = tci(y["RD"])
                frow.append(dict(tag="planI", model="formula traders", market=mk, round=rnd, sessions=y["seed"].nunique(), sessions_with_trades=int((y["nTrades"] > 0).sum()),
                                 RD=s["mean"], RD_lo=s["lo"], RD_hi=s["hi"], RD_sd=s["sd"], RD_n=s["n"], nTrades=float(y["nTrades"].mean())))
    fs = pd.DataFrame(frow)
    fs.to_csv(f"{csv_dir}/llm_free_summary.csv", index=False, float_format="%.5g")
    pd.DataFrame(ftest).to_csv(f"{csv_dir}/llm_free_tests.csv", index=False, float_format="%.5g")

    # ---- what the far answers are: one row per model, market and experience (pooled over sessions) ----
    # "payments counted twice": the stated value equals the fundamental value plus, once more, the expected
    # payments that remain (falling: FV + 5k = 2 FV; rising: FV - 5k; k = periods left, this one included).
    erow = []
    for tag in free:
        if not len(free[tag]):
            continue
        _, _, c = load_grid(out_dir, f"l2_free_{tag}", with_calls=True)
        c = c[c["value"].notna() & c["fv"].notna()].copy()
        c["market"] = c["cell"].str.split("__").str[0]
        c["d"] = c["value"] - c["fv"]
        T = int(free[tag]["T"].iloc[0]) if "T" in free[tag].columns else 20
        c["k"] = T - c["period"] + 1
        scale = {"falling": 52.5, "flat": 50.0, "rising": 52.5}
        for mk, _ in MARKETS:
            x = c[c["market"] == mk]
            if x.empty:
                continue
            far = x["d"].abs() > 0.25 * scale[mk]
            twice = (x["d"] - 5 * x["k"]).abs() <= 1 if mk == "falling" else ((x["d"] + 5 * x["k"]).abs() <= 1 if mk == "rising" else pd.Series(False, index=x.index))
            for grp_name, sel in (("all", pd.Series(True, index=x.index)), ("new", x["exp"] == 0), ("experienced", x["exp"] > 0)):
                y = x[sel]
                if y.empty:
                    continue
                f = far[sel]
                erow.append(dict(tag=tag, market=mk, traders=grp_name, sessions=y.groupby(["cell", "seed"]).ngroups, answers=len(y), far=int(f.sum()),
                                 far_share=float(f.mean()), far_above=int((f & (y["d"] > 0)).sum()), far_below=int((f & (y["d"] < 0)).sum()),
                                 far_counted_twice=int((f & twice[sel]).sum()), exact_share=float((y["d"].abs() <= 0.01 * scale[mk]).mean())))
    pd.DataFrame(erow).to_csv(f"{csv_dir}/llm_free_errors.csv", index=False, float_format="%.5g")

    # ---- the prices traders chose, pooled over answers: medians, because a few asks are very high ----
    qrow = []
    for tag in free:
        if not len(free[tag]):
            continue
        _, _, c = load_grid(out_dir, f"l2_free_{tag}", with_calls=True)
        c = c[c["fv"].notna()].copy()
        c["market"] = c["cell"].str.split("__").str[0]
        scale = {"falling": 52.5, "flat": 50.0, "rising": 52.5}
        for mk, _ in MARKETS:
            x = c[c["market"] == mk]
            if x.empty:
                continue
            b = x[(x["action"] == "BUY") & x["price"].notna()]
            a = x[(x["action"] == "SELL") & x["price"].notna()]
            qrow.append(dict(tag=tag, market=mk, decisions=int(x["action"].isin(["BUY", "SELL", "HOLD"]).sum()), buy=len(b), sell=len(a), hold=int((x["action"] == "HOLD").sum()),
                             bid_median_pct=float(100 * ((b["price"] - b["fv"]) / scale[mk]).median()) if len(b) else np.nan,
                             ask_median_pct=float(100 * ((a["price"] - a["fv"]) / scale[mk]).median()) if len(a) else np.nan,
                             bid_below_or_at_value=float((b["price"] <= b["fv"]).mean()) if len(b) else np.nan,
                             ask_above_or_at_value=float((a["price"] >= a["fv"]).mean()) if len(a) else np.nan,
                             bid_strictly_above_value=float((b["price"] > b["fv"]).mean()) if len(b) else np.nan,
                             ask_strictly_below_value=float((a["price"] < a["fv"]).mean()) if len(a) else np.nan))
    pd.DataFrame(qrow).to_csv(f"{csv_dir}/llm_free_quotes.csv", index=False, float_format="%.5g")

    if len(fs) and (fs["tag"] != "planI").any():
        def row(tag, mk):
            return fs[(fs["tag"] == tag) & (fs["market"] == mk)].set_index("round")
        L = [r"\begin{table}[H]", r"\centering", r"\begin{threeparttable}",
             r"\caption{Language-model traders who set their own prices, in three payoff-consistent markets (per cent of the mean fundamental value)}\label{tab:llmfree}",
             r"\footnotesize", r"\begin{tabular}{@{}llrrrr@{}}", r"\toprule",
             r"Market and traders & & Round 1 & Round 2 & Round 3 & Mixed round \\", r"\midrule"]
        for mk, mlab in MARKETS:
            L.append(rf"\multicolumn{{6}}{{@{{}}l}}{{\textit{{{mlab}}}}} \\")
            y = row("planI", mk)
            if len(y):
                L.append("Formula traders & price ($\\RD$) & " + " & ".join(f2(y.loc[r, "RD"], 1) if r in y.index else "--" for r in (1, 2, 3, 4)) + r" \\")
            for tag, mlabel in FREE:
                y = row(tag, mk)
                if y.empty:
                    continue
                n = int(y["sessions"].max())
                L.append(f"{mlabel}, {n} sessions & stated value & " + " & ".join(
                    with_ci(dict(n=y.loc[r, "valueRD_n"], mean=y.loc[r, "valueRD"], lo=y.loc[r, "valueRD_lo"], hi=y.loc[r, "valueRD_hi"]), 1) if r in y.index else "--" for r in (1, 2, 3, 4)) + r" \\")
                L.append(" & share at the value, \\% & " + " & ".join(f2(y.loc[r, "valueShareExact"], 1) if r in y.index else "--" for r in (1, 2, 3, 4)) + r" \\")
                L.append(" & buy / sell / hold & " + " & ".join(
                    f"{y.loc[r, 'actBuy']:.0f} / {y.loc[r, 'actSell']:.0f} / {y.loc[r, 'actHold']:.0f}" if r in y.index else "--" for r in (1, 2, 3, 4)) + r" \\")
                L.append(" & trades per round & " + " & ".join(f2(y.loc[r, "nTrades"], 1) if r in y.index else "--" for r in (1, 2, 3, 4)) + r" \\")
            L.append(r"\addlinespace")
        L[-1] = r"\bottomrule"
        L += [r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
              r"\item Ten traders, twenty periods, half of the traders replaced before the mixed round. Formula traders: 200 sessions per market, about 1,500 trades per round. "
              r"Language-model traders state a value and send at most one order per period at a price of their choice. "
              r"``Stated value'' is the mean difference between the stated value and the fundamental value, divided by the mean fundamental value of the round; brackets are 95 per cent $t$ intervals over sessions. "
              r"``Share at the value'' is the percentage of stated values within one per cent of the mean fundamental value (half a cent) of the fundamental value of the period. "
              r"``Buy / sell / hold'' are the mean numbers of each decision among the 200 of a round. "
              r"The numbers of sessions are those finished when the runs were stopped (Appendix~\ref{app:departures}). "
              r"Sources: \texttt{m1\_markets}, \texttt{l2\_free\_nano}, \texttt{l2\_free\_mini} and \texttt{l2\_free\_full} output files.",
              r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
        write(f"{tex_dir}/tab_llmfree.tex", L)

    pd.set_option("display.width", 260)
    pd.set_option("display.max_rows", 300)
    if len(cs):
        print(cs[(cs["round"] == 0)].pivot_table(index="asset", columns="source", values="RD").round(2).to_string())
    if len(fs):
        show = ["tag", "market", "round", "sessions", "sessions_with_trades", "valueRD", "valueRD_lo", "valueRD_hi", "valueAbsRD", "valueShareExact", "valueShareFar",
                "quoteMidRD", "bidRD", "askRD", "actBuy", "actSell", "actHold", "nTrades", "RD", "llmUnusable"]
        print(fs[[c for c in show if c in fs.columns]].round(2).to_string())


if __name__ == "__main__":
    main()
