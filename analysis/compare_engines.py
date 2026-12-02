"""Compare the round-level output of the same grid run on two versions of the platform's engine files.

The single sessions of version 7 of the paper were final on 20 April 2026; the last commit of the
platform before that is 3b0e57d (20 April, 14:32 +0800). The production runs of version 8 use the last
commit of the repository, 604ef12 (22 April). This script checks whether the two engines give the same
output for formula-defined traders, cell by cell and seed by seed.

  engine_check.csv   one row per grid and cell: session-rounds compared, session-rounds identical in every
                     outcome column, largest absolute difference of the tick measure (percentage points)

Usage: python compare_engines.py <dir_a> <dir_b> <out_csv> <grid> [<grid> ...]
"""
import sys

import numpy as np
import pandas as pd

OUTCOME = ["signedPct", "absPct", "signedPctOverP", "tradeSignedPct", "RD", "RAD", "nTrades", "volume", "staleShare",
           "negInvAgentTicks", "negCashAgentTicks", "shareNovice", "novOmega", "vetOmega", "transferWeightApplied"]
KEY = ["cell", "seed", "round"]


def main():
    a_dir, b_dir, out = sys.argv[1:4]
    rows = []
    for grid in sys.argv[4:]:
        a = pd.read_csv(f"{a_dir}/{grid}_rounds.csv")
        b = pd.read_csv(f"{b_dir}/{grid}_rounds.csv")
        cols = [c for c in OUTCOME if c in a.columns and c in b.columns]
        m = a[KEY + cols].merge(b[KEY + cols], on=KEY, how="outer", suffixes=("_a", "_b"), indicator=True)
        both = m[m["_merge"] == "both"]
        same = np.ones(len(both), dtype=bool)
        for c in cols:
            x, y = both[f"{c}_a"].to_numpy(float), both[f"{c}_b"].to_numpy(float)
            same &= (x == y) | (np.isnan(x) & np.isnan(y))
        both = both.assign(identical=same, d=100 * (both["signedPct_a"] - both["signedPct_b"]).abs())
        g = both.groupby("cell", sort=False).agg(session_rounds=("identical", "size"), identical=("identical", "sum"), max_abs_diff_tick=("d", "max")).reset_index()
        g.insert(0, "grid", grid)
        g["only_in_one_run"] = int((m["_merge"] != "both").sum())
        rows.append(g)
        print(f"{grid}: {len(both)} session-rounds in both runs ({int((m['_merge'] != 'both').sum())} in one only); "
              f"identical in all {len(cols)} outcome columns: {int(same.sum())}; largest |difference| of the tick measure: {both['d'].max():.6g} points; "
              f"cells with any difference: {int((g['identical'] < g['session_rounds']).sum())} of {len(g)}")
    t = pd.concat(rows, ignore_index=True)
    t.to_csv(out, index=False, float_format="%.6g")
    bad = t[t["identical"] < t["session_rounds"]]
    if len(bad):
        print(bad.to_string())


if __name__ == "__main__":
    main()
