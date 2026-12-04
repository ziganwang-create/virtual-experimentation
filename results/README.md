# Results

Everything here is derived from the raw output of `replication/batch.js` by `analysis/build_all.sh`. Nothing is typed by hand.

## Raw output (not in this repository)

The raw files are about 1.5 GB and are kept by the author with their SHA-256 checksums. They can be regenerated on any machine (about 21 process-hours for the seven grids, roughly three hours on eight processes):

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
- `<grid>_decomp.csv` (not in the repository: 60 MB; written here by `build_all.sh`, and kept with the raw output): one row per cell, seed and round. Predicted belief gap (recursion), logged belief gap, price minus belief, tick measure, RD, price position between the two experience groups. `belief_gap_traded` is the belief gap over the periods that have a transaction, so that `price_gap = belief_gap_traded + p_minus_b` holds exactly; it differs from `belief_gap` only in the no-noise cells and in 26 session-rounds of the cells at the design of Dufwenberg, Lindqvist and Moore.
- `analytic_prediction.csv`, `analytic_mixed.csv`: the recursion of Section 4 of the paper, with no simulation.
- `compare_v7_table1.csv`, `compare_v7_table4.csv`, `llm_vs_plan1.csv`: each single-session value of version 7 beside the distribution of the new sessions of the same cell and round.
- `composition.csv`, `composition_thresholds.csv`, `channels.csv`, `omega_dose.csv`, `stochastic.csv`, `mixed_tests.csv`, `cash_composition.csv`, `sensitivity.csv`, `transfer_equal_weight.csv`, `transfer_equal_weight_pairs.csv`, `transfer_weight_response.csv`, `transfer_weight_effect.csv`, `dlm_compare.csv`, `numbers_baseline.csv`: the numbers behind individual tables and figures of the paper.
- `contrasts.csv`: the paired contrasts of the appendix table (mean difference, standard error, interval, share of pairs with a positive difference).
- `design_count.csv`: every cell of the seven grids with a hash of its output and the first cell that produced the same output; 488 cells, 412 distinct designs.
- `engine_check.csv`: grids G1 and G2 run on the platform's engine as of commit `3b0e57d` (20 April 2026) against the production runs on commit `604ef12`, cell by cell.
- `smoke_*`: the 120-session smoke grid run when the runner was built.
- `accounting_lw.csv`: the two-part accounting of mispricing in mirror markets (`analysis/accounting_lw.py`). Model rows: formula traders in the falling, flat and rising market under four endowments, by round, with the relative deviation of each market, L = (falling − rising)/2 and W = (falling + rising)/2 computed seed by seed, and paired 95 per cent intervals over 200 seeds. Human rows: the same arithmetic on published pairs, in the papers' own relative measure; for a pair whose two markets have different mean values that arithmetic misleads, which is why the paper uses `human_lag_stockl2015.csv` for the one clean pair.
- `human_lag_stockl2015.csv`: the three deterministic regimes of Stöckl, Huber and Kirchler (2015) in currency, the self-weight of the belief recursion fitted to their falling regime, and what it implies for the other two (`analysis/human_lag.py`). Published numbers and value paths read from their Figure 1; no simulation.

## Sessions with language-model traders

Written by `analysis/tables_llm.py` from the session files of `replication/batch_llm.js` and the round file of `replication/batch_markets.js` (`LLM_DIR=<dir> bash analysis/build_all.sh <raw_dir>`; reading the files calls no model). The arms and the numbers of sessions are in the top-level README and in `replication/BRIEF_LLM.md`. Round 0 in these files is the mean over the four rounds of a session.

- `llm_coded_summary.csv`: the platform's Plan II and Plan III with every decision the model's (L1), the random chooser (L0), the matched chooser (L0m) and the formula traders, by asset and round: relative deviation over periods with a trade, the trade mean, numbers of trades and of each action, with 95% t intervals over sessions.
- `llm_coded_tests.csv`: L1 minus each benchmark and Plan II minus Plan III, paired by seed; round 3 minus round 1, paired by session.
- `llm_shares.csv`: the model's shares of bid, ask and hold by plan, asset and round; the input of the matched chooser.
- `llm_free_summary.csv`: traders who set their own prices (L2 and the second wording), by model, market and round: stated value against the fundamental value, share of answers at the value and far from it, the same by experience group, decisions, quotes and trades.
- `llm_free_tests.csv`: stated value and share of far values in round 3 minus round 1, and experienced minus new traders in round 4, paired by session; the falling market minus the rising one in round 1, paired by seed.
- `llm_free_errors.csv`: the stated values more than 25 per cent of the mean value away from the fundamental value: how many, on which side, and how many equal the fundamental value plus or minus the expected payments still to come.
- `llm_free_quotes.csv`: submitted bids and asks against the fundamental value.
- `llm_flags.csv`: one row per session with a model: requests, requests without a usable answer, answers cut off by the length limit.

- `deepseek_sessions.csv`, `deepseek_paired.csv`, `deepseek_weight.csv`, `deepseek_readings.csv`, `deepseek_served.csv`: the eighteen sessions with a second provider's model (`analysis/tables_deepseek.py`; definitions in `replication/BRIEF_DEEPSEEK.md`): outcomes by arm, market, seed and round; the consensus arm minus the baseline arm, paired by seed; the weight on the number shown with its placebo; the reading of each market by the rules fixed in advance; the model names and fingerprints returned.
- `llm_heterogeneity.csv`, `llm_heterogeneity_same_seat.csv`, `llm_disagreement_trade.csv` and the same three with the prefix `deepseek_`: disagreement among traders of one model (share of periods in which all ten state the same value, persistence and spread of far answers, what in a trader's situation goes with them, whether the same seat errs under another model) and its link with trade (share of periods with a trade with and without disagreement, stated values of buyer and seller, trade price against the value).

- `e2_session_round.csv`, `e2_reading_a.csv`, `e2_reading_b.csv`, `e2_readings.json`, `e2_round_profile.csv`, `e2_by_round_and_experience.csv`: the sixteen sessions on experience with the value withheld and the two pilot sessions (`analysis/e2.py`; plan, plan check and result in `replication/BRIEF_DEEPSEEK.md`, Plan E2): outcomes by session and round, the two readings fixed before the run with their yardsticks, and the share of answers at the value by round, seed, period and experience (Tables `tab_e2` and `tab_e2round` of the paper).
- `page_check_p1.csv`: the one session run from the served page with a provider's model, by round, beside the runner's three sessions of the same cell (`analysis/page_check.py`).
- `pilot_e1_value_not_given.csv`: the two pilot sessions in which the numbers of the fundamental value are withheld, beside their twins with the value given, by market and round (`analysis/pilot_e1.py`; purpose and reading in `replication/BRIEF_DEEPSEEK.md`).

These numbers come from 1 to 11 sessions per cell and have not been checked by an independent reader.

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
