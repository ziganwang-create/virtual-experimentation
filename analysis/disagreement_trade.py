"""Does disagreement among language-model traders go with trade? (post hoc, 3 December 2026)

For every period of the stored free-arm sessions: the spread of the stated values across the ten traders
and whether a trade took place; and for every trade, the stated values of the buyer and of the seller in
that period and the price against the fundamental value.

Usage: python -s analysis/disagreement_trade.py <llm_out_dir> <out_csv> [grid ...]
"""
import glob
import gzip
import json
import os
import sys

import numpy as np
import pandas as pd

GRIDS = ["l2_free_nano", "l2_free_mini", "l2_free_full", "l2_free_plain"]


def main():
    out_dir, out_csv = sys.argv[1], sys.argv[2]
    grids = sys.argv[3:] or GRIDS
    per_rows, tr_rows = [], []
    for grid in grids:
        for fp in sorted(glob.glob(os.path.join(out_dir, grid, "sessions", "*.json.gz"))):
            with gzip.open(fp, "rt", encoding="utf-8") as f:
                p = json.load(f)
            market, tag = p["cell"].split("__")[0], p["cell"].split("__")[1]
            T = p["config"]["T"]
            fv = {(x["round"], x["period"]): x["fv"] for x in p["periods"]}
            scale = {r: np.mean([fv[(r, t)] for t in range(1, T + 1)]) for r in {x["round"] for x in p["periods"]}}
            val = {}
            for c in p["calls"]:
                q = c.get("parsed") or {}
                if q.get("usable") and q.get("value") is not None and q["value"] >= 0:
                    val[(c["round"], c["period"], c.get("agentId"))] = q["value"]
            ntr = {}
            for t in p["trades"]:
                k = (t["round"], t["period"])
                ntr[k] = ntr.get(k, 0) + 1
                b, s = val.get((t["round"], t["period"], t.get("buyer"))), val.get((t["round"], t["period"], t.get("seller")))
                tr_rows.append(dict(tag=tag, market=market, seed=p["seed"], round=t["round"], period=t["period"], price_rd=100 * (t["price"] - fv[k]) / scale[t["round"]],
                                    buyer_value_rd=(100 * (b - fv[k]) / scale[t["round"]] if b is not None else np.nan),
                                    seller_value_rd=(100 * (s - fv[k]) / scale[t["round"]] if s is not None else np.nan)))
            for (r, t_), f_ in fv.items():
                vs = [v for (rr, tt, a), v in val.items() if rr == r and tt == t_]
                if len(vs) >= 2:
                    per_rows.append(dict(tag=tag, market=market, seed=p["seed"], round=r, period=t_, spread=100 * float(np.std(vs)) / scale[r],
                                         disagree=len(set(vs)) > 1, trades=ntr.get((r, t_), 0)))
    per, tr = pd.DataFrame(per_rows), pd.DataFrame(tr_rows)
    out = []
    for (tag, market), g in per.groupby(["tag", "market"]):
        a, b = g[g["disagree"]], g[~g["disagree"]]
        x = tr[(tr.tag == tag) & (tr.market == market)]
        both = x.dropna(subset=["buyer_value_rd", "seller_value_rd"])
        out.append(dict(tag=tag, market=market, periods=len(g), periods_with_disagreement=100 * g["disagree"].mean(),
                        trade_share_when_disagree=100 * (a["trades"] > 0).mean() if len(a) else np.nan,
                        trade_share_when_agree=100 * (b["trades"] > 0).mean() if len(b) else np.nan,
                        trades=len(x), mean_price_rd=x["price_rd"].mean() if len(x) else np.nan,
                        buyer_value_above_seller=100 * (both["buyer_value_rd"] > both["seller_value_rd"]).mean() if len(both) else np.nan,
                        buyer_value_equal_seller=100 * (both["buyer_value_rd"] == both["seller_value_rd"]).mean() if len(both) else np.nan,
                        mean_buyer_value_rd=both["buyer_value_rd"].mean() if len(both) else np.nan,
                        mean_seller_value_rd=both["seller_value_rd"].mean() if len(both) else np.nan))
    res = pd.DataFrame(out)
    res.to_csv(out_csv, index=False, float_format="%.4g")
    pd.set_option("display.width", 250)
    print(res.round(1).to_string(index=False))


if __name__ == "__main__":
    main()
