"""Outcomes of grid d12_free_deepseek: the free-price arm with a second provider's model, without and
with the consensus line (replication/BRIEF_DEEPSEEK.md). Written and tested on mock sessions before any
session with a model was run; the definitions below are the ones the brief fixes.

Reads the session files directly (every prompt, answer and consensus record). No model is called.

  deepseek_sessions.csv   one row per arm, market, seed and round (round 0 = the four rounds together):
                          stated value against the fundamental value (per cent of the mean value of the
                          round), share of answers at the value, far share, the two named error patterns,
                          decisions, trades, requests without an answer
  deepseek_paired.csv     consensus arm minus baseline arm, by seed, market and round, with all answers,
                          without far answers and without the answers that count the payments twice
  deepseek_weight.csv     the weight on the number shown, by arm, market and seed (the baseline arm is the
                          placebo: the same number, drawn the same way, stored and not shown)
  deepseek_readings.csv   the reading of each market by the rules of the brief
  deepseek_served.csv     model names and fingerprints returned by the provider, reasoning, answers cut off
  tab_llmds.tex           the table for the paper (only when <tex_dir> is given)

The weight. For an answer of trader i in period t >= 2 of a round let g = stated value - value of the
period, c = number of the consensus line - value of the period, and g1 the trader's own g of the period
before. All three are demeaned within session, round and period, which removes everything the ten traders
share in a period (the step of the value among it). The weight is the coefficient on c in the least-squares
regression of g on c and g1, per session and market. It uses only the differences between the numbers that
different traders are shown in the same period, which come from the random draw of five others. Where every
trader of every period was shown the same number the weight is not defined, and the file says so.

Usage: python -s analysis/tables_deepseek.py <out_dir> <csv_dir> [<tex_dir>] [--grid NAME]
"""
import glob
import gzip
import json
import os
import sys

import numpy as np
import pandas as pd

MARKETS = ["falling", "flat", "rising"]
ARMS = ["free", "consensus"]
MARGIN_VALUE = 2.0     # "at the value": within 2 percentage points of the mean value (BRIEF_LLM.md)
MARGIN_W_ZERO = 0.10   # weight net of the placebo counted as zero
MARGIN_W_POS = 0.20    # weight net of the placebo counted as leaning


def load(out_dir, grid):
    calls, rounds, served = [], [], []
    files = sorted(glob.glob(os.path.join(out_dir, grid, "sessions", "*.json.gz")))
    for fp in files:
        with gzip.open(fp, "rt", encoding="utf-8") as f:
            p = json.load(f)
        market, tag = p["cell"].split("__")[0], p["cell"].split("__")[1]
        arm = "consensus" if tag.startswith("consensus") else "free"
        seed = p["seed"]
        T = p["config"]["T"]
        fv = {(x["round"], x["period"]): x["fv"] for x in p["periods"]}
        scale = {r: np.mean([fv[(r, t)] for t in range(1, T + 1)]) for r in sorted({x["round"] for x in p["periods"]})}
        for r in p["rounds"]:
            rounds.append(dict(arm=arm, market=market, seed=seed, round=r["round"], nTrades=r.get("nTrades"), llmCalls=r.get("llmCalls"),
                               llmErrors=r.get("llmErrors"), llmUnusable=r.get("llmUnusable"), llmTruncated=r.get("llmTruncated")))
        u = p["meta"].get("usage", {})
        served.append(dict(arm=arm, market=market, seed=seed, models=json.dumps(u.get("servedModels", {}), sort_keys=True),
                           fingerprints=json.dumps(u.get("fingerprints", {}), sort_keys=True), reasoningTokens=u.get("reasoningTokens", 0),
                           reasoningContent=u.get("reasoningContent", 0), refusedByCap=u.get("refusedByCap", 0), requests=u.get("requests", 0),
                           promptTokens=u.get("promptTokens", 0), cachedTokens=u.get("cachedTokens", 0), completionTokens=u.get("completionTokens", 0)))
        for c in p["calls"]:
            q = c.get("parsed") or {}
            ok = bool(q.get("usable")) and q.get("value") is not None and q["value"] >= 0
            k = c.get("consensus") or {}
            calls.append(dict(arm=arm, market=market, seed=seed, round=c["round"], period=c["period"], agentId=c.get("agentId"), exp=c.get("exp"),
                              answered=c.get("error") is None and c.get("response") is not None, usable=bool(q.get("usable")),
                              action=q.get("action"), value=(q["value"] if ok else np.nan), fv=fv[(c["round"], c["period"])],
                              scale=scale[c["round"]], T=T, cons=(k.get("value") if k.get("value") is not None else np.nan),
                              cons_shown=bool(k.get("shown")), cons_n=k.get("n", 0), cons_far=k.get("far", 0)))
    c = pd.DataFrame(calls)
    if c.empty:
        raise SystemExit(f"no session file under {os.path.join(out_dir, grid, 'sessions')}")
    c["d"] = c["value"] - c["fv"]
    c["k"] = c["T"] - c["period"] + 1
    c["far"] = c["d"].abs() > 0.25 * c["scale"]
    # the value plus, once more, the expected payments that remain (falling: FV + 5k; rising: FV - 5k)
    c["twice"] = np.where(c["market"] == "falling", (c["d"] - 5 * c["k"]).abs() <= 1,
                          np.where(c["market"] == "rising", (c["d"] + 5 * c["k"]).abs() <= 1, False)) & c["value"].notna()
    # the value of an earlier period of the round, read from the table (falling: FV + 5j; rising: FV - 5j, j = 1 .. t-1), and not the present one
    j = np.where(c["market"] == "falling", c["d"] / 5.0, np.where(c["market"] == "rising", -c["d"] / 5.0, np.nan))
    c["lagtab"] = (np.abs(j - np.round(j)) <= 0.2) & (np.round(j) >= 1) & (np.round(j) <= c["period"] - 1) & c["value"].notna() & ~c["twice"]
    return c, pd.DataFrame(rounds), pd.DataFrame(served)


def summarise(c, rounds):
    rows = []
    for (arm, market, seed), g in c.groupby(["arm", "market", "seed"]):
        for rnd in [0, 1, 2, 3, 4]:
            x = g if rnd == 0 else g[g["round"] == rnd]
            if x.empty:
                continue
            v = x[x["value"].notna()]
            rr = rounds[(rounds.arm == arm) & (rounds.market == market) & (rounds.seed == seed)]
            rr = rr if rnd == 0 else rr[rr["round"] == rnd]
            rows.append(dict(arm=arm, market=market, seed=seed, round=rnd, requests=len(x), answered=int(x["answered"].sum()), with_value=len(v),
                             valueRD=100 * (v["d"] / v["scale"]).mean() if len(v) else np.nan,
                             valueAbsRD=100 * (v["d"].abs() / v["scale"]).mean() if len(v) else np.nan,
                             share_at_value=100 * (v["d"].abs() <= 0.01 * v["scale"]).mean() if len(v) else np.nan,
                             far_share=100 * v["far"].mean() if len(v) else np.nan,
                             twice_share=100 * v["twice"].mean() if len(v) else np.nan,
                             lagtab_share=100 * v["lagtab"].mean() if len(v) else np.nan,
                             valueRD_no_twice=100 * (v.loc[~v["twice"], "d"] / v.loc[~v["twice"], "scale"]).mean() if (~v["twice"]).any() else np.nan,
                             valueRD_no_far=100 * (v.loc[~v["far"], "d"] / v.loc[~v["far"], "scale"]).mean() if (~v["far"]).any() else np.nan,
                             buy=int((x["action"] == "BUY").sum()), sell=int((x["action"] == "SELL").sum()), hold=int((x["action"] == "HOLD").sum()),
                             trades=float(rr["nTrades"].sum()), trades_per_round=float(rr["nTrades"].mean())))
    return pd.DataFrame(rows)


def paired(s):
    a = s[s.arm == "consensus"].set_index(["market", "seed", "round"])
    b = s[s.arm == "free"].set_index(["market", "seed", "round"])
    idx = a.index.intersection(b.index)
    out = pd.DataFrame(index=idx)
    for col in ["valueRD", "valueRD_no_twice", "valueRD_no_far", "share_at_value", "far_share", "twice_share", "lagtab_share", "trades_per_round"]:
        out["diff_" + col] = a.loc[idx, col] - b.loc[idx, col]
        out["consensus_" + col] = a.loc[idx, col]
        out["baseline_" + col] = b.loc[idx, col]
    return out.reset_index()


def weight_of(x):
    """Coefficient on c in the regression of g on c and the trader's own lagged g, all demeaned within
    round and period. Returns (weight, number of answers, sum of squares of the demeaned c)."""
    x = x.sort_values(["round", "agentId", "period"]).copy()
    x["g"] = x["d"]
    x["c"] = x["cons"] - x["fv"]
    x["g1"] = x.groupby(["round", "agentId"])["g"].shift(1)
    same = x.groupby(["round", "agentId"])["period"].shift(1) == x["period"] - 1
    x = x[same & x["g"].notna() & x["c"].notna() & x["g1"].notna()]
    if len(x) < 10:
        return np.nan, len(x), 0.0
    for col in ("g", "c", "g1"):
        x[col] = x[col] - x.groupby(["round", "period"])[col].transform("mean")
    scc = float((x["c"] ** 2).sum())
    if scc < 1e-9:
        return np.nan, len(x), scc
    X = x[["c", "g1"]].to_numpy()
    if float((x["g1"] ** 2).sum()) < 1e-9:
        X = X[:, :1]
    beta = np.linalg.lstsq(X, x["g"].to_numpy(), rcond=None)[0]
    return float(beta[0]), len(x), scc


def weights(c):
    rows = []
    for (arm, market, seed), g in c.groupby(["arm", "market", "seed"]):
        for name, sel in (("all", g["value"].notna()), ("no_far", g["value"].notna() & ~g["far"]), ("no_twice", g["value"].notna() & ~g["twice"])):
            # an answer that is left out is left out as the dependent value and as the lagged value; the number shown stays what it was
            w, n, scc = weight_of(g[sel])
            shown = g[(g["period"] > 1)]
            rows.append(dict(arm=arm, market=market, seed=seed, answers=name, weight=w, n=n, ss_c=scc,
                             share_lines_with_five=float((shown["cons_n"] == 5).mean()) if len(shown) else np.nan,
                             lines_with_a_far_value=int((shown["cons_far"] > 0).sum())))
    return pd.DataFrame(rows)


def readings(p, w):
    rows = []
    for mk in MARKETS:
        d0 = p[(p.market == mk) & (p["round"] == 0)].sort_values("seed")
        d = d0["diff_valueRD"].to_numpy()
        dn = d0["diff_valueRD_no_twice"].to_numpy()
        # reported variant: without far answers (on planted sessions it returns 0 for traders who do not
        # read the number and 0.36 to 0.40 for a true weight of 0.4; the other two variants do not)
        wt = w[(w.market == mk) & (w.answers == "no_far")].pivot(index="seed", columns="arm", values="weight")
        net = (wt["consensus"] - wt["free"]).to_numpy() if {"consensus", "free"} <= set(wt.columns) else np.array([])
        if len(d) == 0:
            continue
        no_shift = bool(np.all(np.abs(d) <= MARGIN_VALUE))
        same_sign = bool(np.all(d > MARGIN_VALUE) or np.all(d < -MARGIN_VALUE))
        same_sign_net = bool(np.all(dn > MARGIN_VALUE) or np.all(dn < -MARGIN_VALUE))
        defined = len(net) > 0 and bool(np.all(np.isfinite(net)))
        if no_shift:
            reading = "no shift: in every session the stated value of the consensus arm is within the margin of its baseline twin"
        elif same_sign and same_sign_net:
            reading = "shift of one sign in every session, also without the answers that count the payments twice"
        elif same_sign:
            reading = "shift of one sign in every session that does not survive leaving out the answers that count the payments twice"
        else:
            reading = "mixed: the sessions do not agree"
        if not defined:
            wread = "weight not defined in at least one session (every trader was shown the same number, or too few answers)"
        elif np.all(np.abs(net) <= MARGIN_W_ZERO):
            wread = "weight net of the placebo within the zero margin in every session"
        elif np.all(net >= MARGIN_W_POS):
            wread = "weight net of the placebo above the leaning margin in every session"
        else:
            wread = "weight net of the placebo between the margins or not of one kind across sessions"
        rows.append(dict(market=mk, sessions=len(d), diff_valueRD_by_seed=" / ".join(f"{x:.2f}" for x in d),
                         diff_valueRD_no_twice_by_seed=" / ".join(f"{x:.2f}" for x in dn),
                         weight_net_of_placebo_by_seed=" / ".join("n.d." if not np.isfinite(x) else f"{x:.2f}" for x in net),
                         reading_of_the_shift=reading, reading_of_the_weight=wread))
    return pd.DataFrame(rows)


def f(x, d=1):
    if x is None or not np.isfinite(x):
        return "--"
    s = f"{x:.{d}f}"
    if float(s) == 0:
        s = f"{0:.{d}f}"
    return s.replace("-", "$-$")


def three(vals, d=1):
    return " / ".join(f(v, d) for v in vals)


def tex(s, p, w, served, path):
    L = [r"\begin{table}[H]", r"\centering",
         r"\caption{A second provider's model in the three payoff-consistent markets, without and with the average of what five others stated (three sessions per cell)}\label{tab:llmds}",
         r"\begin{threeparttable}", r"\footnotesize",
         r"\begin{tabular}{@{}llrlrrrr@{}}", r"\toprule",
         r"Market & Arm & \multicolumn{2}{c}{Stated value, per cent} & At the & Counted & Buy / sell / hold & Trades \\",
         r" & & mean & by session & value, \% & twice, \% & per round & per round \\", r"\midrule"]
    for mk in MARKETS:
        for i, arm in enumerate(ARMS):
            x = s[(s.market == mk) & (s.arm == arm) & (s["round"] == 0)].sort_values("seed")
            if x.empty:
                continue
            nr = 4.0
            L.append(" & ".join([mk.capitalize() if i == 0 else "", "baseline" if arm == "free" else "with the average",
                                 f(x["valueRD"].mean(), 2), three(x["valueRD"], 2), f(x["share_at_value"].mean(), 1), f(x["twice_share"].mean(), 1),
                                 f"{x['buy'].mean() / nr:.0f} / {x['sell'].mean() / nr:.0f} / {x['hold'].mean() / nr:.0f}", f(x["trades_per_round"].mean(), 1)]) + r" \\")
        d = p[(p.market == mk) & (p["round"] == 0)].sort_values("seed")
        wt = w[(w.market == mk) & (w.answers == "no_far")].pivot(index="seed", columns="arm", values="weight")
        net = (wt["consensus"] - wt["free"]) if {"consensus", "free"} <= set(wt.columns) else pd.Series(dtype=float)
        if len(d):
            L.append(r" & difference, paired by seed & " + f(d["diff_valueRD"].mean(), 2) + " & " + three(d["diff_valueRD"], 2) + r" & & & & \\")
            L.append(r" & weight on the number shown, net of the placebo & " + (f(net.mean(), 2) if len(net) and np.all(np.isfinite(net)) else "n.d.") + " & "
                     + " / ".join("n.d." if not np.isfinite(v) else f(v, 2) for v in net) + r" & & & & \\")
        if mk != MARKETS[-1]:
            L.append(r"\addlinespace")
    models = sorted({m for js in served["models"] for m in json.loads(js)})
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize",
          r"\item Ten traders, four rounds of twenty periods, half of the traders replaced before round 4; seeds 1 to 3, the same in both arms. Model as returned by the provider: "
          + ", ".join(r"\texttt{" + m.replace("_", r"\_") + "}" for m in models) + r". ``Stated value'' is the mean difference between the stated value and the fundamental value over the four rounds, divided by the mean fundamental value. ``At the value'' is the share of stated values within one per cent of the mean value of the fundamental value of the period. ``Counted twice'' is the share of stated values equal, within a cent, to the fundamental value plus or minus the expected payments still to come. In the second arm each trader is shown, from the second period of a round on, the average of the values that five of the other traders, drawn at random, stated in the period before; in the baseline arm the same number is drawn and stored but not shown. The weight is the coefficient on that number in a regression of the stated value on it and on the trader's own value of the period before, all three measured from the fundamental value and demeaned within session, round and period, without the stated values more than 25 per cent of the mean value away from the fundamental value; the entry is the consensus arm minus the baseline arm, and ``n.d.'' means that every trader of every period was shown the same number. No interval is given for a cell of three sessions. Source: \texttt{d12\_free\_deepseek} session files.",
          r"\end{tablenotes}", r"\end{threeparttable}", r"\end{table}"]
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(L) + "\n")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    grid = "d12_free_deepseek"
    if "--grid" in sys.argv:
        grid = sys.argv[sys.argv.index("--grid") + 1]
        args = [a for a in args if a != grid]
    out_dir, csv_dir = args[0], args[1]
    tex_dir = args[2] if len(args) > 2 else None
    c, rounds, served = load(out_dir, grid)
    s = summarise(c, rounds)
    p = paired(s)
    w = weights(c)
    r = readings(p, w)
    os.makedirs(csv_dir, exist_ok=True)
    s.to_csv(f"{csv_dir}/deepseek_sessions.csv", index=False, float_format="%.5g")
    p.to_csv(f"{csv_dir}/deepseek_paired.csv", index=False, float_format="%.5g")
    w.to_csv(f"{csv_dir}/deepseek_weight.csv", index=False, float_format="%.5g")
    r.to_csv(f"{csv_dir}/deepseek_readings.csv", index=False)
    served.to_csv(f"{csv_dir}/deepseek_served.csv", index=False)
    if tex_dir:
        tex(s, p, w, served, f"{tex_dir}/tab_llmds.tex")
    pd.set_option("display.width", 250)
    pd.set_option("display.max_colwidth", 120)
    print(s[s["round"] == 0][["arm", "market", "seed", "with_value", "valueRD", "share_at_value", "far_share", "twice_share", "lagtab_share", "trades_per_round"]].round(2).to_string(index=False))
    print(w.pivot_table(index=["market", "seed", "answers"], columns="arm", values="weight").round(3).to_string())
    print(r.to_string(index=False))
    print("models served:", sorted({m for js in served["models"] for m in json.loads(js)}), "| sessions:", len(served))


if __name__ == "__main__":
    main()
