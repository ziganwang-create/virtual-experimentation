"""Pilot E1 (replication/BRIEF_DEEPSEEK.md): the two sessions in which traders are told the rules of the
asset and not the numbers of its fundamental value, beside their twins with the value given (same seed).

Usage: python -s analysis/pilot_e1.py <dir with e1_value_not_given_pilot> <dir with d12_free_deepseek> <out_csv>
"""
import glob
import gzip
import json
import os
import sys

import numpy as np
import pandas as pd


def load(path, want):
    rows, trades = [], []
    for fp in sorted(glob.glob(os.path.join(path, "sessions", "*.json.gz"))):
        with gzip.open(fp, "rt", encoding="utf-8") as f:
            p = json.load(f)
        market, tag = p["cell"].split("__")[0], p["cell"].split("__")[1]
        if not want(tag, p["seed"], market):
            continue
        T = p["config"]["T"]
        fv = {(x["round"], x["period"]): x["fv"] for x in p["periods"]}
        scale = np.mean([fv[(1, t)] for t in range(1, T + 1)])
        for c in p["calls"]:
            q = c.get("parsed") or {}
            ok = bool(q.get("usable")) and q.get("value") is not None and q["value"] >= 0
            rows.append(dict(tag=tag, market=market, seed=p["seed"], round=c["round"], period=c["period"], agent=c.get("agentId"), exp=c.get("exp"),
                             value=(q["value"] if ok else np.nan), fv=fv[(c["round"], c["period"])], scale=scale, T=T, action=q.get("action"),
                             price=q.get("price"), reason=(q.get("reason") or "")[:260]))
        for t in p["trades"]:
            trades.append(dict(tag=tag, market=market, round=t["round"], period=t["period"], price=t["price"], fv=fv[(t["round"], t["period"])], scale=scale))
    d = pd.DataFrame(rows)
    d["d"] = d["value"] - d["fv"]
    d["k"] = d["T"] - d["period"] + 1
    d["exact"] = d["d"].abs() <= 0.01 * d["scale"]
    d["far"] = d["d"].abs() > 0.25 * d["scale"]
    d["twice"] = np.where(d["market"] == "falling", (d["d"] - 5 * d["k"]).abs() <= 1, (d["d"] + 5 * d["k"]).abs() <= 1) & d["value"].notna()
    # one period off: the value of the next period (falling: FV - 5; rising: FV + 5), i.e. the payments counted from the next period on
    d["next"] = np.where(d["market"] == "falling", (d["d"] + 5).abs() <= 1, (d["d"] - 5).abs() <= 1) & d["value"].notna()
    d["prev"] = np.where(d["market"] == "falling", (d["d"] - 5).abs() <= 1, (d["d"] + 5).abs() <= 1) & d["value"].notna()
    return d, pd.DataFrame(trades)


def table(d, tr, label):
    out = []
    for (market, rnd), g in d.groupby(["market", "round"]):
        v = g[g["value"].notna()]
        per = v.groupby("period")["value"]
        t = tr[(tr.market == market) & (tr["round"] == rnd)] if len(tr) else tr
        out.append(dict(arm=label, market=market, round=rnd, answers=len(v), value_rd=100 * (v["d"] / v["scale"]).mean(), at_value=100 * v["exact"].mean(),
                        far=100 * v["far"].mean(), counted_twice=100 * v["twice"].mean(), value_of_next_period=100 * v["next"].mean(),
                        value_of_previous_period=100 * v["prev"].mean(), all_ten_equal=100 * (per.nunique() == 1).mean(),
                        spread=100 * (per.std(ddof=0) / v["scale"].iloc[0]).mean(), buy=int((g["action"] == "BUY").sum()), sell=int((g["action"] == "SELL").sum()),
                        hold=int((g["action"] == "HOLD").sum()), trades=len(t), trade_price_rd=(100 * ((t["price"] - t["fv"]) / t["scale"]).mean() if len(t) else np.nan)))
    return pd.DataFrame(out)


def main():
    e1, d12, out_csv = sys.argv[1:4]
    a, ta = load(os.path.join(e1, "e1_value_not_given_pilot"), lambda tag, seed, m: True)
    b, tb = load(os.path.join(d12, "d12_free_deepseek"), lambda tag, seed, m: tag.startswith("free") and seed == 1 and m in ("falling", "rising"))
    res = pd.concat([table(a, ta, "value not given"), table(b, tb, "value given (twin)")], ignore_index=True)
    res.to_csv(out_csv, index=False, float_format="%.4g")
    pd.set_option("display.width", 260)
    print(res.round(1).to_string(index=False))
    # round 4: new against experienced
    r4 = a[(a["round"] == 4) & a["value"].notna()]
    print(r4.groupby(["market", r4["exp"] > 0]).agg(answers=("d", "size"), value_rd=("d", lambda x: 100 * (x / 52.5).mean()), at_value=("exact", lambda x: 100 * x.mean()), far=("far", lambda x: 100 * x.mean())).round(1).to_string())
    # profile within a round: mean stated value minus value, in cents, by period (rounds pooled)
    prof = a[a["value"].notna()].groupby(["market", "period"])["d"].mean().unstack(0).round(1)
    print(prof.T.to_string())
    # what the off-value answers are
    off = a[a["value"].notna() & ~a["exact"]]
    for mk in ("falling", "rising"):
        x = off[off.market == mk]
        print(mk, "off-value answers:", len(x), "| most common differences (cents):", x["d"].round().value_counts().head(6).to_dict())
        for _, r in x.sample(min(3, len(x)), random_state=1).iterrows():
            print("   r%d p%d fv %.0f value %.0f: %s" % (r["round"], r["period"], r["fv"], r["value"], r["reason"]))


if __name__ == "__main__":
    main()
