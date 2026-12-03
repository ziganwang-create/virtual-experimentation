"""Page check P1 (replication/BRIEF_DEEPSEEK.md): the one session run on the served page with the
provider's model, beside the runner's sessions of the same cell.

Checks fixed before the run:
  1. the system prompt and the ten requests of round 1, period 1 equal those of the runner's recorded
     session of the same cell and seed;
  2. the page's count of tokens equals the sum of the usage fields of the recorded answers; the hosts
     the page asked are listed;
  3. outcomes by round, page session beside the runner's sessions of the cell.

Usage: python -s analysis/page_check.py <page record .json.gz> <dir with d12_free_deepseek> <cell name> <out_csv>
"""
import glob
import gzip
import json
import os
import sys

import numpy as np
import pandas as pd


def rows_of(calls, fv, T, label):
    scale = np.mean([fv[(1, t)] for t in range(1, T + 1)])
    out = []
    for c in calls:
        q = c.get("parsed") or {}
        ok = bool(q.get("usable")) and q.get("value") is not None and q["value"] >= 0
        out.append(dict(src=label, round=c["round"], period=c["period"], agent=c.get("agentId"), exp=c.get("exp"),
                        value=(q["value"] if ok else np.nan), fv=fv[(c["round"], c["period"])], scale=scale,
                        action=q.get("action"), error=bool(c.get("error"))))
    return pd.DataFrame(out)


def table(d, trades, fv, scale, label):
    out = []
    for rnd, g in d.groupby("round"):
        v = g[g["value"].notna()]
        dd = v["value"] - v["fv"]
        per = v.groupby("period")["value"]
        t = [x for x in trades if x["round"] == rnd]
        tp = np.mean([(x["price"] - fv[(x["round"], x["period"])]) / scale for x in t]) * 100 if t else np.nan
        out.append(dict(session=label, round=rnd, answers=len(g), with_value=len(v), no_decision=int((~g["action"].isin(["BUY", "SELL", "HOLD"])).sum()),
                        at_value=100 * (dd.abs() <= 0.01 * scale).mean(), far=100 * (dd.abs() > 0.25 * scale).mean(),
                        value_rd=100 * (dd / scale).mean(), all_ten_equal=100 * (per.nunique() == 1).mean(),
                        buy=int((g["action"] == "BUY").sum()), sell=int((g["action"] == "SELL").sum()), hold=int((g["action"] == "HOLD").sum()),
                        trades=len(t), trade_price_rd=tp))
    return pd.DataFrame(out)


def main():
    page_file, d12, cell, out_csv = sys.argv[1:5]
    with gzip.open(page_file, "rt", encoding="utf-8") as f:
        P = json.load(f)
    rec = P["record"]
    T = rec["T"]
    fvp = {(int(r), i + 1): x for r, xs in rec["fundamentalValue"].items() for i, x in enumerate(xs)}

    runs = {}
    for fp in sorted(glob.glob(os.path.join(d12, "d12_free_deepseek", "sessions", cell + "__s*.json.gz"))):
        with gzip.open(fp, "rt", encoding="utf-8") as f:
            r = json.load(f)
        runs[r["seed"]] = r
    twin = runs[rec["seed"]]

    print("page address:", P["pageAddress"], "| model asked:", P["model"], "| served:", P["pageBudget"].get("servedModels"), "| complete:", rec["complete"], "| wall time (s):", round(P["wallMs"] / 1000))
    print("design: market", rec["market"], "| value given", rec["valueGiven"], "| consensus", rec["consensus"], "| wording", rec["promptVariant"], "| seed", rec["seed"],
          "| N", rec["N"], "R", rec["R"], "T", rec["T"], "| new traders in round", rec["replacementRound"], ":", rec["newTradersInReplacementRound"])
    tc = twin["config"]
    print("runner twin: seed", twin["seed"], "| N", tc["N"], "R", tc["R"], "T", tc["T"], "| srr", tc["srr"])

    # 1. what was sent
    same_sys = rec["systemPrompt"] == twin["system"]
    print("\n1. system prompt equal to the runner's:", same_sys, "(%d characters)" % len(rec["systemPrompt"]))
    first_p = {c["agentId"]: c["user"] for c in rec["calls"] if c["round"] == 1 and c["period"] == 1}
    first_r = {c["agentId"]: c["user"] for c in twin["calls"] if c["round"] == 1 and c["period"] == 1}
    eq = [first_p.get(k) == first_r.get(k) for k in sorted(first_r)]
    print("   requests of round 1, period 1 equal to the runner's: %d of %d" % (sum(eq), len(eq)))
    if not all(eq) or not same_sys:
        for k in sorted(first_r):
            if first_p.get(k) != first_r.get(k):
                a, b = first_p.get(k) or "", first_r[k]
                i = next((j for j in range(min(len(a), len(b))) if a[j] != b[j]), min(len(a), len(b)))
                print("   first difference, trader", k, "at character", i, "| page:", repr(a[max(0, i - 40):i + 60]), "| runner:", repr(b[max(0, i - 40):i + 60]))
                break
    exp_p = sorted((c["round"], c["period"], c["agentId"], c.get("exp")) for c in rec["calls"])
    exp_r = sorted((c["round"], c["period"], c["agentId"], c.get("exp")) for c in twin["calls"])
    print("   same traders asked in the same rounds and periods with the same experience:", exp_p == exp_r, "(%d and %d requests)" % (len(exp_p), len(exp_r)))
    div_p = [(d["round"], d["period"], round(d["value"], 9)) for d in rec["dividends"]]
    print("   dividends drawn on the page:", len(div_p), "| first five:", div_p[:5])

    # 2. the page's own count
    us = [c.get("usage") or {} for c in rec["calls"]]
    pt, ct = sum(u.get("prompt_tokens", 0) for u in us), sum(u.get("completion_tokens", 0) for u in us)
    b = P["pageBudget"]
    print("\n2. tokens, page's count against the sum over recorded answers: prompt %d / %d, answer %d / %d; answers without a usage field: %d; answers with an error: %d; requests not sent: %d"
          % (b["promptTokens"], pt, b["completionTokens"], ct, sum(1 for u in us if not u), sum(1 for c in rec["calls"] if c.get("error")), b["refused"]))
    print("   requests by host:", P["requestsByHost"], "| failed requests:", P["nFailedRequests"], "| page errors:", len(P["pageErrors"]), "| console errors:", P["nConsoleErrors"])
    print("   file written by the page's Download button:", P["downloadedFile"])

    # 3. outcomes
    dp = rows_of(rec["calls"], fvp, T, "page")
    scale = dp["scale"].iloc[0]
    tabs = [table(dp, rec["trades"], fvp, scale, "page, seed %d" % rec["seed"])]
    for seed, r in sorted(runs.items()):
        fvr = {(x["round"], x["period"]): x["fv"] for x in r["periods"]}
        dr = rows_of(r["calls"], fvr, r["config"]["T"], "runner")
        tabs.append(table(dr, r["trades"], fvr, dr["scale"].iloc[0], "runner, seed %d" % seed))
    res = pd.concat(tabs, ignore_index=True)
    res.to_csv(out_csv, index=False, float_format="%.4g")
    pd.set_option("display.width", 250)
    print("\n3. outcomes by round")
    print(res.round(1).to_string(index=False))
    tot = res.groupby("session", sort=False).agg(answers=("answers", "sum"), no_decision=("no_decision", "sum"), at_value=("at_value", "mean"),
                                                   all_ten_equal=("all_ten_equal", "mean"), buy=("buy", "sum"), sell=("sell", "sum"), hold=("hold", "sum"), trades=("trades", "sum"))
    print("\n   by session (shares are means over the four rounds)")
    print(tot.round(1).to_string())


if __name__ == "__main__":
    main()
