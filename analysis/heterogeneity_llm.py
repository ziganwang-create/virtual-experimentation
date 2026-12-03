"""Where do language-model traders disagree, and where does the disagreement come from?

Descriptive, written on 3 December 2026 after the sessions of 2 December were known (post hoc). It reads
the stored free-arm sessions (every prompt and answer) and asks, for each model and market:

  1. how much traders of one market disagree at a point in time (cross-sectional spread of the stated
     value within a period), and in how many periods all ten state the same value;
  2. whether a far answer (more than 25 per cent of the mean value away from the fundamental value) is a
     property of the draw or of the trader's situation: its persistence from one period to the next for
     the same trader, and the spread of far answers over trader-rounds against a binomial with the same
     rate;
  3. what in the trader's situation goes with it: experience (earlier rounds shown or not), shares held,
     cash, the period of the round;
  4. whether the same seat errs under different models (same seed and market give the same endowments and
     dividends), which would point to the situation and away from the model.

No model is called. Usage: python -s analysis/heterogeneity_llm.py <llm_out_dir> <out_csv> [grid ...]
"""
import glob
import gzip
import json
import os
import re
import sys

import numpy as np
import pandas as pd

GRIDS = ["l2_free_nano", "l2_free_mini", "l2_free_full", "l2_free_plain"]
POS = re.compile(r"Cash: (-?\d+) cents\. Shares: (-?\d+)\.")


def load(out_dir, grid):
    rows = []
    for fp in sorted(glob.glob(os.path.join(out_dir, grid, "sessions", "*.json.gz"))):
        with gzip.open(fp, "rt", encoding="utf-8") as f:
            p = json.load(f)
        parts = p["cell"].split("__")
        market, tag = parts[0], parts[1]
        T = p["config"]["T"]
        fv = {(x["round"], x["period"]): x["fv"] for x in p["periods"]}
        scale = {r: np.mean([fv[(r, t)] for t in range(1, T + 1)]) for r in {x["round"] for x in p["periods"]}}
        for c in p["calls"]:
            q = c.get("parsed") or {}
            ok = bool(q.get("usable")) and q.get("value") is not None and q["value"] >= 0
            m = POS.search(c.get("user") or "")
            rows.append(dict(grid=grid, tag=tag, market=market, seed=p["seed"], round=c["round"], period=c["period"], agent=c.get("agentId"),
                             exp=c.get("exp"), value=(q["value"] if ok else np.nan), fv=fv[(c["round"], c["period"])], scale=scale[c["round"]],
                             T=T, cash=(float(m.group(1)) if m else np.nan), shares=(float(m.group(2)) if m else np.nan), action=q.get("action")))
    d = pd.DataFrame(rows)
    if d.empty:
        return d
    d["d"] = d["value"] - d["fv"]
    d["rd"] = 100 * d["d"] / d["scale"]
    d["far"] = (d["d"].abs() > 0.25 * d["scale"]) & d["value"].notna()
    d["exact"] = (d["d"].abs() <= 0.01 * d["scale"]) & d["value"].notna()
    return d


def describe(d):
    out = []
    for (grid, tag, market), g in d.groupby(["grid", "tag", "market"]):
        v = g[g["value"].notna()]
        per = v.groupby(["seed", "round", "period"])
        sd = per["rd"].std(ddof=0)
        allsame = per["value"].nunique() == 1
        # persistence of a far answer for the same trader within a round
        s = v.sort_values(["seed", "round", "agent", "period"])
        prev = s.groupby(["seed", "round", "agent"])["far"].shift(1)
        p_after_far = s.loc[prev == True, "far"].mean() if (prev == True).any() else np.nan
        p_after_ok = s.loc[prev == False, "far"].mean() if (prev == False).any() else np.nan
        # far answers per trader-round against a binomial with the same rate
        tr = v.groupby(["seed", "round", "agent"])["far"].agg(["sum", "count"])
        p = v["far"].mean()
        n = tr["count"].mean()
        binom_var = n * p * (1 - p)
        row = dict(grid=grid, tag=tag, market=market, sessions=g.groupby("seed").ngroups, answers=len(v),
                   mean_rd=v["rd"].mean(), exact_share=100 * v["exact"].mean(), far_share=100 * p,
                   spread_within_period=sd.mean(), periods_all_same_share=100 * allsame.mean(),
                   far_after_far=100 * p_after_far if p_after_far == p_after_far else np.nan,
                   far_after_ok=100 * p_after_ok if p_after_ok == p_after_ok else np.nan,
                   trader_rounds=len(tr), trader_rounds_with_no_far=100 * (tr["sum"] == 0).mean(),
                   trader_rounds_with_half_far=100 * (tr["sum"] >= 0.5 * tr["count"]).mean(),
                   overdispersion=(tr["sum"].var(ddof=1) / binom_var) if binom_var > 0 else np.nan)
        for name, sel in (("new", v["exp"] == 0), ("experienced", v["exp"] > 0), ("no_shares", v["shares"] == 0), ("one_to_three_shares", (v["shares"] >= 1) & (v["shares"] <= 3)),
                          ("four_or_more_shares", v["shares"] >= 4), ("first_half", v["period"] <= v["T"] / 2), ("second_half", v["period"] > v["T"] / 2)):
            row["far_" + name] = 100 * v.loc[sel, "far"].mean() if sel.any() else np.nan
            row["n_" + name] = int(sel.sum())
        cash_med = v["cash"].median()
        row["far_cash_below_median"] = 100 * v.loc[v["cash"] < cash_med, "far"].mean()
        row["far_cash_above_median"] = 100 * v.loc[v["cash"] >= cash_med, "far"].mean()
        out.append(row)
    return pd.DataFrame(out)


def same_seat(d):
    """Far answers of a seat (seed, market, round, agent) under two models: does the same seat err?"""
    rows = []
    tr = d[d["value"].notna()].groupby(["grid", "market", "seed", "round", "agent"])["far"].mean().reset_index()
    grids = sorted(tr["grid"].unique())
    for i, a in enumerate(grids):
        for b in grids[i + 1:]:
            x = tr[tr.grid == a].merge(tr[tr.grid == b], on=["market", "seed", "round", "agent"], suffixes=("_a", "_b"))
            for mk, g in x.groupby("market"):
                if len(g) > 5 and g["far_a"].std() > 0 and g["far_b"].std() > 0:
                    rows.append(dict(grid_a=a, grid_b=b, market=mk, seats=len(g), corr=float(np.corrcoef(g["far_a"], g["far_b"])[0, 1])))
                else:
                    rows.append(dict(grid_a=a, grid_b=b, market=mk, seats=len(g), corr=np.nan))
    return pd.DataFrame(rows)


def main():
    out_dir, out_csv = sys.argv[1], sys.argv[2]
    grids = sys.argv[3:] or GRIDS
    d = pd.concat([load(out_dir, g) for g in grids], ignore_index=True)
    res = describe(d)
    res.to_csv(out_csv, index=False, float_format="%.4g")
    seat = same_seat(d)
    seat.to_csv(out_csv.replace(".csv", "_same_seat.csv"), index=False, float_format="%.4g")
    pd.set_option("display.width", 250)
    cols = ["tag", "market", "sessions", "answers", "mean_rd", "exact_share", "far_share", "spread_within_period", "periods_all_same_share", "far_after_far", "far_after_ok", "overdispersion"]
    print(res[cols].round(2).to_string(index=False))
    cols2 = ["tag", "market", "far_new", "far_experienced", "far_no_shares", "far_one_to_three_shares", "far_four_or_more_shares", "far_first_half", "far_second_half", "far_cash_below_median", "far_cash_above_median", "trader_rounds_with_no_far", "trader_rounds_with_half_far"]
    print(res[cols2].round(1).to_string(index=False))
    print(seat.round(3).to_string(index=False))


if __name__ == "__main__":
    main()
