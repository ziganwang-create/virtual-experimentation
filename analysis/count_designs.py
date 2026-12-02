"""Count the distinct designs behind the grids.

Some designs appear in more than one grid (the baseline cell is in G1, on the diagonal of G2, at 50 per
cent replacement in G3, in G4 with both schedules as coded, and at weight 1 in G4b). With the same seed
they give the same output, which is a check on determinism but not new evidence. Two cells count as the
same design when their round-level output is identical for every seed and round (all numeric columns of
the rounds file except the cell name and the labels of the variant switches).

  design_count.csv   one row per cell: grid, cell, hash of its output, the first cell with the same hash

Usage: python count_designs.py <raw_dir> <out_csv> <grid> [<grid> ...]
"""
import hashlib
import sys

import pandas as pd

# outcome columns: what the session produced, not how the cell was labelled
OUTCOME = ["round", "asset", "signedPct", "absPct", "signedPctOverP", "tradeSignedPct", "RD", "RAD", "nTrades", "volume",
           "staleShare", "negInvAgentTicks", "negCashAgentTicks", "shareNovice", "novOmega", "vetOmega"]


def main():
    raw, out = sys.argv[1], sys.argv[2]
    rows = []
    for grid in sys.argv[3:]:
        d = pd.read_csv(f"{raw}/{grid}_rounds.csv")
        cols = [c for c in OUTCOME if c in d.columns]
        for cell, g in d.groupby("cell", sort=False):
            g = g.sort_values(["seed", "round"])
            h = hashlib.sha256(pd.util.hash_pandas_object(g[["seed"] + cols], index=False).values.tobytes()).hexdigest()[:16]
            rows.append(dict(grid=grid, cell=cell, sessions=g["seed"].nunique(), session_rounds=len(g), output_hash=h))
    t = pd.DataFrame(rows)
    first = t.drop_duplicates("output_hash").set_index("output_hash")
    t["first_seen_as"] = [f"{first.loc[h, 'grid']}:{first.loc[h, 'cell']}" for h in t["output_hash"]]
    t["repeat"] = t.duplicated("output_hash")
    t.to_csv(out, index=False)
    n_cells, n_distinct = len(t), int((~t["repeat"]).sum())
    print(f"cells run: {n_cells}; sessions run: {int(t['sessions'].sum())}")
    print(f"distinct designs: {n_distinct}; sessions in distinct designs: {int(t.loc[~t['repeat'], 'sessions'].sum())}")
    print(f"repeated cells: {n_cells - n_distinct}; by grid: {t[t['repeat']].groupby('grid').size().to_dict()}")


if __name__ == "__main__":
    main()
