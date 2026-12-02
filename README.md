# Virtual experimentation: asset-market platform and replication code

Code and results for the paper "Which Assets Bubble More? A Virtual Experimentation Approach" (Zigan Wang), version 8, December 2026.

## What is here

| Folder | Content |
|---|---|
| `platform/` | The virtual trading platform used for the paper: a browser-based continuous double auction with six asset environments and three agent architectures (Plan I formula-defined, Plan II and Plan III LLM-driven). Open `platform/index.html` in a browser to run it. Unmodified third-party code (see below). |
| `replication/` | Headless runner that drives the same engine files from Node, so that every cell of the paper's tables can be repeated over many seeded sessions. Checked against the real page in headless Chrome, bit for bit (`replication/VALIDATION.md`). How the model works, with line references: `replication/MODEL_NOTES.md`. |
| `grids/` | The seven grid files that define every cell of version 8: 488 cells, 200 seeded sessions each, 97,600 sessions. Some designs appear in more than one grid; counted once there are 412 designs and 82,400 sessions (`results/design_count.csv`). |
| `analysis/` | Python scripts that turn the raw runner output into the summaries in `results/` and the tables and figures of the paper. `analysis/build_all.sh` runs all of them. |
| `data/` | The single-session tables of version 7 of the paper, parsed into a CSV, for the comparison with the new runs. |
| `results/` | Derived results: one summary row per cell and round, session-level decompositions, and the numbers behind each table and figure (`results/README.md`). |

The raw output of the runs (one row per session and round, and one per session, round and period; about 1.5 GB) is not in this repository. It can be regenerated from the grid files and seeds; `results/README.md` says how and where the stored copy is.

## Where the platform code comes from

`platform/` is a copy of the public repository <https://github.com/Mon-ius/assets> at commit `604ef12` (22 April 2026), with its full commit history. The code was written by Monius. It was served at <https://assets.m0nius.com>, and the slides of April and May 2026 link to it through `www.wangzigan.com/research/assetbubble`. The copy was taken on 2 December 2026, when that redirect no longer worked and no copy of the code was held on this account.

The original repository carries no licence file. This repository is private for that reason; it should be made public only after the author of the platform code agrees to a licence.

Nothing under `platform/` has been edited. `platform/CNAME` and `platform/.github/` are inactive in this location and are kept only so that the copy matches the source.

## Reproducing the paper's numbers

Requirements: Node 22 for the runs; Python 3 with numpy, pandas and matplotlib for the analysis.

```
cd replication
for g in g1_table1 g2_table4 g3_composition g4_channels g4a_transfer_weight g4b_transfer_weight_own g5_sensitivity; do
  node batch.js ../grids/$g.json --workers 8 --out <raw_dir>
done
cd ..
bash analysis/build_all.sh <raw_dir> <paper_dir>
```

The second command writes the summaries to `results/` and the LaTeX tables and PDF figures to `<paper_dir>/tables` and `<paper_dir>/figures`. The same grid file, engine files and Node version give byte-identical raw output.

## What was not run

No session with language-model traders (Plan II, Plan III) was run for version 8. The tables on those traders in the paper are the single sessions of April 2026, reported as such.
