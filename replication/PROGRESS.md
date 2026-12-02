# Replication runner: progress log

State on 2 December 2026: **all deliverables written; acceptance test passed at the primary level.**
No production grid has been run (the user launches those).

## Done and verified
- `engine_loader.js`: loads the 7 original engine files into a vm context in index.html order; cuts
  `_pearson`, `_ensureSessionAssets`, `_sessionAssetCorr`, `_rateToTreatment` (main.js) and
  `_mispricingByRound` (ui.js:2094-2116) out of the original source text. `Math.random` inside the vm
  throws; never triggered.
- `run_session.js`: `runSession(config)`, port of `App.rebuild()` with line citations, read-only probes,
  all seven variant switches. Checked: lean vs full logging and reused vs fresh vm context identical
  (6 assets × 2 configs, seed 11). Variant switches behave as specified (`validation/variants_check.txt`).
- `batch.js` + `grids/smoke.json`: smoke grid 6 cells × seeds 1-20 → `../results/smoke_rounds.csv`,
  `smoke_periods.csv`, `smoke_manifest.json`. 1 worker vs 8 workers byte-identical. Wall 9.7 s (8 workers).
  Summary: `validation/smoke_summary.txt` (`node summarize_rounds.js ../results/smoke_rounds.csv`).
- `validate_browser.js`: headless Chrome 158 (Edge 158 exits at launch on this machine). 22 sessions in
  three batches; per-round mispricing bit-identical in 22/22; price path, trades, replaced ids and final
  agent states bit-identical in 22/22; 5/22 have last-bit dividend differences (max rel 7.8e-16), caused by
  Math.cos/log/exp differing by 1 ulp between Node 22 and Chrome 158 (`validation/libm_check_output.txt`).
  Page defaults at load equal the runner's ported defaults. Record: `validation/browser_validation.json`.
- `VALIDATION.md`, `MODEL_NOTES.md`, `README.md` written. `model_facts.js` → `validation/model_facts.txt`
  (36-pair transfer table etc.). Timing: `validation/timing.txt`.

## Commands that reproduce the checks
```
node batch.js grids/smoke.json --workers 1 --out <tmp>    # then cmp with ../results/smoke_*.csv
node validate_browser.js --browser chrome
node validation/libm_check.js
node model_facts.js > validation/model_facts.txt
node summarize_rounds.js ../results/smoke_rounds.csv
```
(The lean-vs-full equality check was an inline `node -e` script: runSession with lean true and false,
fresh platform for the second, comparing rounds, periods, priceHistory and trades.)

## Open
- Independent review of the runner code (fresh-context reviewer and a model from another vendor) has not
  been done in this task.
- Edge could not be driven; only Chrome was used.
- `results/analytic_prediction.csv` belongs to the coordinator; not touched.
