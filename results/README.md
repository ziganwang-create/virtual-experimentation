# Results

Everything here is derived from the raw output of `replication/batch.js` by `analysis/build_all.sh`. Nothing is typed by hand.

## Raw output (not in this repository)

The raw files are about 1.5 GB and live on the research NAS at `Z:\projects\virtual-experimentation\results_raw\` (see the README there). They can be regenerated on any machine (about 21 process-hours for the seven grids, roughly three hours on eight processes):

```
cd replication
for g in g1_table1 g2_table4 g3_composition g4_channels g4a_transfer_weight g4b_transfer_weight_own g5_sensitivity; do
  node batch.js ../grids/$g.json --workers 8 --out <raw_dir>
done
bash ../analysis/build_all.sh <raw_dir>
```

Same grid file, same engine files and same Node version give byte-identical output. Each grid uses seeds 1 to 200 for every cell. Two details for anyone who compares files byte for byte:

- The stored round files of G1, G2 and G3 were written before four columns (`cashMin`, `cashMax`, `invMin`, `invMax`; empty unless a cell sets endowments) were appended to the runner's output. A rerun with the current runner gives the same rows with those four empty columns added (checked for G1 and G2: every common column identical). The period files are byte-identical.
- The `codeHash` in the manifests was computed on a Windows checkout, where the engine files have CRLF line endings. On a checkout with LF endings the hash differs and the output does not (checked on the smoke grid, byte for byte).

| Grid | Cells | Sessions | What it varies |
|---|---|---|---|
| `g1_table1` | 66 | 13,200 | six same-asset markets by the eleven parameter rows of Table 1 of version 7 |
| `g2_table4` | 36 | 7,200 | every pair of training and test asset under the coded transfer rule |
| `g3_composition` | 66 | 13,200 | share of new traders in the test round, 0 to 100% |
| `g4_channels` | 80 | 16,000 | experience schedules on and off, common self-weight, no messages, no noise, reserved orders, reference value shown in the two stochastic markets |
| `g4a_transfer_weight` | 150 | 30,000 | transfer weight set to 0, 0.25, 0.5, 0.75, 1 for every cross-asset pair |
| `g4b_transfer_weight_own` | 30 | 6,000 | the same five weights when the training asset is the test asset (run after the result check, to complete the planned grid) |
| `g5_sensitivity` | 60 | 12,000 | risk-neutral traders, ticks per period, six traders, common self-weight with equal noise, more shares, less cash, and the design of Dufwenberg, Lindqvist and Moore (2005) |

## Files here

- `<grid>_summary.csv`: one row per cell and round. For each measure: number of sessions, mean, standard deviation, standard error, normal and bootstrap 95% intervals, median, quartiles, share of sessions with a positive value. Ratio measures are in per cent.
- `<grid>_decomp.csv` (not in the repository: 60 MB; written here by `build_all.sh`, and stored beside the raw output on the NAS in `results_derived\`): one row per cell, seed and round. Predicted belief gap (recursion), logged belief gap, price minus belief, tick measure, RD, price position between the two experience groups. `belief_gap_traded` is the belief gap over the periods that have a transaction, so that `price_gap = belief_gap_traded + p_minus_b` holds exactly; it differs from `belief_gap` only in the no-noise cells and in 26 session-rounds of the cells at the design of Dufwenberg, Lindqvist and Moore.
- `analytic_prediction.csv`, `analytic_mixed.csv`: the recursion of Section 4 of the paper, with no simulation.
- `compare_v7_table1.csv`, `compare_v7_table4.csv`, `llm_vs_plan1.csv`: each single-session value of version 7 beside the distribution of the new sessions of the same cell and round.
- `composition.csv`, `composition_thresholds.csv`, `channels.csv`, `omega_dose.csv`, `stochastic.csv`, `mixed_tests.csv`, `cash_composition.csv`, `sensitivity.csv`, `transfer_equal_weight.csv`, `transfer_equal_weight_pairs.csv`, `transfer_weight_response.csv`, `transfer_weight_effect.csv`, `dlm_compare.csv`, `numbers_baseline.csv`: the numbers behind individual tables and figures of the paper.
- `contrasts.csv`: the paired contrasts of the appendix table (mean difference, standard error, interval, share of pairs with a positive difference).
- `design_count.csv`: every cell of the seven grids with a hash of its output and the first cell that produced the same output; 488 cells, 412 distinct designs.
- `engine_check.csv`: grids G1 and G2 run on the platform's engine as of commit `3b0e57d` (20 April 2026) against the production runs on commit `604ef12`, cell by cell.
- `smoke_*`: the 120-session smoke grid run when the runner was built.

## Measures

- `signedPct`: the platform's own round-level measure, the mean over price-history entries (one per tick) of (P − FV)/FV. `tradeSignedPct` is the same over transactions; `signedPctOverP` divides by P.
- `RD`, `RAD`: relative deviation and relative absolute deviation of Stöckl, Huber and Kirchler (2010), from period volume-weighted mean prices and the mean FV of the round.

## The check against the engine of 20 April 2026

The single sessions of version 7 were final on 20 April 2026; the last commit of the platform before that is `3b0e57d`. To repeat the check that this engine and the production engine (`604ef12`) give the same output for formula-defined traders:

```
mkdir -p <tmp>/platform <tmp>/replication <tmp>/out
git -C <clone of Mon-ius/assets> archive 3b0e57d | tar -x -C <tmp>/platform
cp replication/*.js <tmp>/replication/
(cd <tmp>/replication && node batch.js <lab>/grids/g1_table1.json --workers 8 --out <tmp>/out \
                      && node batch.js <lab>/grids/g2_table4.json --workers 8 --out <tmp>/out)
python -s analysis/compare_engines.py <tmp>/out <raw_dir> results/engine_check.csv g1_table1 g2_table4
```

Result of 2 December 2026: 102 cells, 20,400 sessions, 88,800 session-rounds, all identical in the fifteen outcome columns; the two period-level files are byte-identical with the production ones.
