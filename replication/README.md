# Headless Plan I runner for the Virtual Trading Platform

Runs Plan I sessions (formula-defined agents, no LLM) of the simulator in `../platform/` without a
browser, on the original engine files loaded unmodified into a Node `vm` context. Checked against the real
page in headless Chrome: same seed, same per-round mispricing, bit for bit (`VALIDATION.md`). How the model
works, with line references: `MODEL_NOTES.md`.

Requirements: Node 22. No dependency is needed to run sessions or grids; `puppeteer-core` (dev only) is used
by `validate_browser.js`.

## Files

| File | Role |
|---|---|
| `engine_loader.js` | loads utility, messaging, assets, market, agents, logger, engine (in index.html order) and cuts `_pearson`, `_ensureSessionAssets`, `_sessionAssetCorr`, `_rateToTreatment` (main.js) and `_mispricingByRound` (ui.js) out of the original sources |
| `run_session.js` | `runSession(config)`: one session; port of `App.rebuild()` with line citations; probes; variants |
| `batch.js` | grid of cells × seeds over up to 8 worker threads; writes CSVs to `../results/` |
| `summarize_rounds.js` | mean and SD of `signedPct` etc. by cell and round from a rounds CSV |
| `model_facts.js` | transfer-weight table, asset paths, experience schedule (feeds MODEL_NOTES.md) |
| `validate_browser.js` | the acceptance test against the page |
| `grids/smoke.json` | six same-asset baseline cells × seeds 1-20 |

## One session

```
node run_session.js                                   # baseline, Linear Declining, seed 1
node run_session.js "{\"seed\":7,\"preAsset\":\"cyclicalSine\"}"
```
From code:
```js
const { runSession } = require('./run_session');
const res = runSession({ seed: 7, preAsset: 'linearGrowth', postAsset: 'linearDeclining' });
res.rounds;   // one object per round (columns below)
res.periods;  // one object per round × period
res.meta;     // treatmentSize, transfer weight as coded and as used, replaced ids, code hash
```

### Config fields (defaults = the site at the paper's baseline)

| Field | Default | Meaning |
|---|---|---|
| `seed` | 1 | engine seed, integer in [1, 2^32 − 1]; the page draws it in `App._rollSeed` |
| `sessionIndex` | 1 | position of the session in the site's 10-session batch (1..10); changes only the RW/JC FV paths |
| `N` | 10 | number of agents (site slider 6..100; runner accepts 2..100) |
| `R` | 4 | rounds per session |
| `r` | 4 | replacement round: fresh agents arrive for round r (2 ≤ r ≤ R) |
| `srr` | 0.5 | session replacement rate; round(srr × N) agents are replaced (site range 0.10..1.00; runner accepts 0..1) |
| `preAsset`, `postAsset` | `linearDeclining`, same as pre | asset ids: `linearDeclining`, `constantPerpetual`, `linearGrowth`, `cyclicalSine`, `randomWalk`, `jumpCrash`; post asset trades from round r on |
| `alpha0`, `sigma0`, `omega0` | 1, 5, 0.6 | novice experience anchors |
| `gammaAlpha`, `gammaSigma` | 0.15, 0.3 | experience growth / decay rates |
| `betas` | {anchor 0.5, trend 0.2, dividend 0.2, narrative 0.1} | heuristic weights (inert when α = 1) |
| `applyBias` | false | Prior Bias toggle (inert in Plan I: no agent has a bias mode) |
| `applyNoise` | true | Prior Noise toggle (ε ~ N(0, σ_i²) on the prior) |
| `riskMix` | {loving 33, neutral 34, averse 33} | risk-preference shares |
| `T`, `ticksPerPeriod` | 20, 18 | periods per round, ticks per period |
| `transferWeight` | null | variant: a number in [0, 1] replacing `sessionAssetCorrAbs` (null = as coded) |
| `omegaSchedule` | `asCoded` | variant `off`: ω = ω0 for all agents in all rounds |
| `sigmaSchedule` | `asCoded` | variant `off`: σ = σ0 for all agents in all rounds |
| `omegaFixed` | null | variant: ω forced to this value for every agent in every round |
| `communication` | true | variant `false`: no peer messages (the site's own switch; also removes the message-jitter draws from the random stream) |
| `fvObserved` | false | variant `true`: for RW and JC the agent's model value is the live FV of the current period (no effect on the other assets, whose model value already equals the FV) |
| `enforceReservation` | false | variant `true`: an order is rejected if the agent's resting asks plus this order exceed its shares, or its resting bids' cost plus this order exceed its cash |
| `lean` | true | runner option, outcome-neutral (validated): skips replay snapshots and verbose logs, indexes the message bus |

Unknown keys are an error.

## A grid

```
node batch.js grids/smoke.json            # up to 8 workers, writes ../results/smoke_*.csv
node batch.js grids/mygrid.json --workers 4 --out D:\some\dir
node summarize_rounds.js ../results/smoke_rounds.csv
```

Grid file:
```json
{
  "name": "G1_table1",
  "seeds": { "from": 1, "to": 200 },
  "base":  { "N": 10 },
  "cells": [
    { "name": "LD_base",  "config": { "preAsset": "linearDeclining" } },
    { "name": "LD_N100",  "config": { "preAsset": "linearDeclining", "N": 100 } },
    { "name": "LD_w0",    "config": { "preAsset": "linearDeclining", "transferWeight": 0 } }
  ]
}
```
- `name`: letters, digits, `_ . -`; used as the file prefix.
- `seeds`: `{from, to}` (inclusive) or `{list: [...]}`. Every cell runs on the same seeds, so cells are
  paired by seed. Cells and `base` may not set `seed`.
- `base` (optional): config fields shared by all cells; a cell's `config` overrides them (`betas` and
  `riskMix` are merged field by field).
- All configs are validated before the first session runs.

Output, in `../results/` unless `--out` is given:
- `<name>_rounds.csv`, `<name>_periods.csv`: rows in cell order, then seed order, then round (and period),
  whatever the number of workers. The same grid gives byte-identical files.
- `<name>_manifest.json`: the grid, the seed list, the number of sessions and the sha256 code hash of the
  platform files the run used (`engine.js`, `market.js`, …, `main.js`, `ui.js`).

Runtime on this machine (shared, so it varies about two-fold; `validation/timing.txt`): 0.3-0.6 s per
session at N = 10 and 3.4-7 s at N = 100 on one core; the smoke grid (120 sessions at N = 10) took 9.7 s
wall time with 8 workers.

## Columns of `<name>_rounds.csv` (one row per cell × seed × round)

Measures follow the brief. "Entries" are the `priceHistory` entries of the round, one per tick; "priced"
entries are those with a last trade price. Fractions are fractions (the site shows signedPct × 100).

| Column | Meaning |
|---|---|
| `cell`, `seed`, `sessionIndex` | keys |
| `N` … `enforceReservation` | the session's config (see table above; `betaAnchor` … `betaNarrative`, `riskLoving` … `riskAverse` spell out the objects) |
| `treatmentSize` | agents replaced at the end of round r − 1 = round(srr × N) |
| `transferWeightCoded` | \|corr\| the site would use for this pre/post pair |
| `round`, `asset` | round number and the asset traded in it |
| `isPostReplacement` | round ≥ r |
| `signedPct` | the site's displayed measure: mean over priced entries of (P − FV)/FV (`ui.js:2094-2116`, the original function) |
| `absPct`, `absMean` | same function: mean of \|P − FV\|/FV, and of \|P − FV\| in cents |
| `signedPctOverP` | mean over the same entries of (P − FV)/P (entries with P = 0 skipped) |
| `nZeroPriceEntries` | entries skipped in `signedPctOverP` because P = 0 |
| `tradeSignedPct` | mean over the round's trades of (trade price − FV of the trade's period)/FV |
| `RD`, `RAD` | mean over periods with trades of (P̄_t − FV_t), resp. \|P̄_t − FV_t\|, divided by \|mean FV over all T periods\|; P̄_t = volume-weighted mean trade price of period t |
| `meanFV` | mean FV over all T periods of the round (the RD/RAD denominator) |
| `nPeriodsWithTrades`, `nPeriodsNoTrade` | periods used and skipped in RD/RAD |
| `nEntries`, `nPriced`, `nUnpriced` | price-history entries in the round, with and without a price |
| `nTrades`, `volume` | trades and shares traded (one share per trade in Plan I) |
| `staleShare` | share of priced entries whose last trade happened in an earlier period of the round |
| `negInvAgentTicks`, `negCashAgentTicks` | agent-ticks with inventory < 0, cash < 0, measured after each tick's trading and before the dividend |
| `agentTicks` | N × ticks in the round (denominator of the two above) |
| `shareNovice` | share of agents with roundsPlayed = 0 in the round |
| `transferWeightApplied` | weight passed to the experience blend in this round (empty before round r) |
| `novAlpha`, `novSigma`, `novOmega` | α, σ, ω actually used by agents with roundsPlayed = 0 (mean over their decisions; empty if none) |
| `vetAlpha`, `vetSigma`, `vetOmega` | the same for agents with roundsPlayed > 0 |
| `vetKmin`, `vetKmax` | smallest and largest roundsPlayed among those agents |
| `reservationRejects` | orders rejected by the `enforceReservation` wrapper (0 when off) |

## Columns of `<name>_periods.csv` (one row per cell × seed × round × period)

| Column | Meaning |
|---|---|
| `cell`, `seed`, `sessionIndex`, `round`, `period`, `asset` | keys |
| `fv` | reference FV of the period (what the site's measure uses) |
| `fvTilde` | the agent's model value FṼ_t (`market.modelBasedFV()`; after the `fvObserved` override if on) |
| `vwap` | volume-weighted mean trade price of the period (empty if no trade) |
| `lastTradePrice` | price of the last trade executed in the period (empty if none) |
| `lastPriceEndOfPeriod` | the displayed last price at the period's final tick (may be older) |
| `volume`, `nTrades` | shares traded and trades in the period |
| `tradeSignedMean` | mean of (trade price − fv)/fv over the period's trades |
| `dividend` | dividend paid per share at the end of the period |
| `priorMeanNovice`, `postMeanNovice` | mean prior and posterior over the decisions of agents with roundsPlayed = 0 in the period (all agents decide every tick, so this is the across-agent mean averaged over ticks) |
| `nNoviceAgentTicks` | number of those decisions |
| `priorMeanVet`, `postMeanVet`, `nVetAgentTicks` | the same for roundsPlayed > 0 |
| `negInvAgentTicks`, `negCashAgentTicks` | as in the rounds file, for this period |

Empty cells mean "not defined" (no trade, no agent in the group, before round r).

## Checking the runner again

```
node validate_browser.js --browser chrome     # about 3 minutes; validation/browser_validation.json
node batch.js grids/smoke.json --workers 1 --out <tmp> && fc /b <tmp>\smoke_rounds.csv ..\results\smoke_rounds.csv
```
If a platform file changes, its sha256 in the manifest changes; rerun the browser check before using new
numbers.
