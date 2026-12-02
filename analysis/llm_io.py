"""Read the session files written by replication/batch_llm.js.

A session file is <dir>/<grid>/sessions/<cell>__s<seed>.json.gz with the rounds, periods, trades and every
prompt and answer of one session. Reading the files directly, and not the assembled CSVs, lets a batch that
is still running be looked at without touching it.
"""
import glob
import gzip
import json
import os

import pandas as pd


def read_session(path):
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return json.load(f)


def load_grid(out_dir, grid, with_calls=False):
    """Return (rounds, periods, calls) data frames for the sessions of a grid that are on disk.

    calls is None unless with_calls is true; it has one row per request with the parsed answer."""
    rounds, periods, calls = [], [], []
    files = sorted(glob.glob(os.path.join(out_dir, grid, "sessions", "*.json.gz")))
    for fp in files:
        p = read_session(fp)
        head = dict(cell=p["cell"], seed=p["seed"])
        for r in p["rounds"]:
            rounds.append(dict(head, **r))
        for r in p["periods"]:
            periods.append(dict(head, **r))
        if with_calls:
            fv = {(x["round"], x["period"]): x["fv"] for x in p["periods"]}
            for c in p["calls"]:
                q = c.get("parsed") or {}
                calls.append(dict(head, round=c["round"], period=c["period"], agentId=c.get("agentId"), exp=c.get("exp"),
                                  action=c.get("action"), price=q.get("price"), value=q.get("value"), reason=q.get("reason"),
                                  fv=fv.get((c["round"], c["period"])), error=c.get("error"), ms=c.get("ms"),
                                  finish=(c.get("usage") or {}).get("finish"), response=c.get("response")))
    return (pd.DataFrame(rounds), pd.DataFrame(periods), pd.DataFrame(calls) if with_calls else None)
