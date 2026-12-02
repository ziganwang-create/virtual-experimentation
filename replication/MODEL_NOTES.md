# Model notes: what the Plan I market does, as coded

Source: `lab/platform/` (github.com/Mon-ius/assets, commit 604ef12). Line numbers refer to those files.
Numbers in this note come from `validation/model_facts.txt` (`node model_facts.js`),
`validation/smoke_summary.txt` (`node summarize_rounds.js ../results/smoke_rounds.csv`) and
`validation/browser_validation.json` (`node validate_browser.js`), all produced on 2 December 2026.
Where the code and the site's own text disagree, I follow the code; the disagreements are listed in section 13.

## 1. Session set-up and seeds

- A press of Start runs a batch of 10 sessions (`main.js:2134-2174`). Each session calls `reset()`
  (`main.js:2214`), which draws a new seed with `Math.random()` in `_rollSeed()` (`main.js:1962-1964`) and
  rebuilds everything in `rebuild()` (`main.js:1973-2102`).
- Engine RNG: `makeRNG(seed)` (mulberry32, `engine.js:24-32`; `main.js:1995`). Sampling RNG for names,
  endowments, risk coefficients and narrative traits: `makeRNG(seed ^ 0xA5A5A5A5)` (`main.js:2003`).
- The batch position of the session (1..10) enters only the seed of the Random Walk and Jump/Crash FV paths
  (`assetFvPathSeed(assetId, session, round, engineSeed)`, `assets.js:567-577`). The same seed in session 1
  and in session 4 gives the same agents and the same deterministic-asset result, but a different RW/JC path.
  The runner takes this as `sessionIndex` (default 1).
- The only `Math.random()` on the Plan I path is the seed roll. The runner replaces `Math.random` inside its
  vm context by a function that throws; no session has thrown.

## 2. The tick loop (`Engine.step`, `engine.js:98-291`)

Per tick, in this order:
1. `tick++` (`:100`).
2. Agent order: a Fisher-Yates shuffle of the agent ids with the engine RNG, redrawn **every tick**
   (`:102-107`). So the order is random and changes each tick.
3. Each agent in that order calls `decide()` (`:109-111`); a bid or ask is submitted at once and matched
   against the book before the next agent moves (`:179-192`). Later agents in the same tick see the book
   and the last price left by earlier ones.
4. `market.recordTick()` (`:201`) appends one `priceHistory` entry.
5. At the last tick of a period (`tick % ticksPerPeriod === 0`, `:212`): the dividend is drawn and paid
   (`:213`), messages are sent (`:216`), then either the period advances and the book is cleared
   (`:217-220`) or the round ends (`:221-283`).

Within `decide()` (Plan I, `agents.js:917-987`): `updateBelief` → `evaluate` → the candidate with the
highest expected utility. Ties go to the earlier candidate (strict `>`, `:924`); hold is listed first.
Engine RNG draws per agent per tick: 2 for the prior noise (none if noise is off or sigma = 0,
`utility.js:227-235`), 1 for the passive bid price, 1 for the passive ask price only if inventory > 0
(`agents.js:811, 829`).

## 3. Price-history entries and the displayed mispricing

- One entry per tick (`market.js:289-299`): `price` = `market.lastPrice`, `fv` = `fundamentalValue()` of the
  current period, plus best bid and ask.
- `lastPrice` is the price of the last trade (`market.js:253`). It carries over ticks and periods without a
  trade and is set to null only at a round boundary (`engine.js:275`). Before the first trade of a round the
  entry has `price = null`.
- The FV on the entry is the reference FV of the period in which the tick falls. For RW and JC this is the
  realised path, not the agent's model value.
- Displayed mispricing of round r (`ui.js:2094-2116`): mean over the round's entries with a price of
  (P − FV)/FV, stored as a fraction and shown ×100 with one decimal (`ui.js:2139`) once the round has ended.
- At the baseline nothing is missing: in the smoke grid (6 assets × 20 seeds × 4 rounds) 0 of 172 800
  entries lack a price, 0 of 9 600 periods have no trade, and 69 of 172 800 priced entries (0.04%) carry a
  price set in an earlier period.

## 4. Orders, matching, tick size

- One share per order. Candidates (`agents.js:756-844`): hold; buy at the best ask (needs cash ≥ ask);
  sell at the best bid (needs inventory > 0); a passive bid at v·U[0.98, 1.01] (needs cash ≥ price);
  a passive ask at v·U[0.99, 1.02] (needs inventory > 0), v = posterior. Passive candidates are scored with
  fill probability 0.3 (`UTILITY_DEFAULTS.passiveFillProb`, `agents.js:535`).
- Prices of passive orders are rounded to 0.01 (cents, `round2`, `agents.js:1123`). A trade prints at the
  resting order's price (`market.js:236`). So the price grid is 0.01¢.
- `submitOrder` checks cash or inventory against **this order only, at submission** (`market.js:203-212`).
  Resting orders reserve nothing. Self-crossing cancels the agent's own resting order (`market.js:230-233`).
  The book is cleared at every period end (`engine.js:219`) and round end (`:276`).
- Consequence: an agent with one share can rest an ask, later sell the same share at the bid, and then have
  the resting ask filled: inventory −1. Cash can go negative the same way on the bid side.
- How often at the baseline (smoke grid, measured after each tick's trading and before the dividend):
  13 861 of 1 728 000 agent-ticks (0.80%) have negative inventory, and every one of the 120 sessions has some
  in every round; 198 agent-ticks (0.011%) have negative cash. Per asset and round see
  `validation/smoke_summary.txt`.
- A short position pays the dividend: `cash += d × inventory` with inventory < 0 (`market.js:283`).

## 5. Beliefs in Plan I (`UtilityAgent.updateBelief`, `agents.js:649-746`)

- Model value FṼ = `market.modelBasedFV()` (`:656-658`), the asset's `modelBasedFV` hook.
- (α, σ, ω) from `experienceEffective(roundsPlayed, ctx.sessionAssetCorrAbs, round ≥ r)` (`:679-686`).
- Prior = max(0, (α·FṼ + (1 − α)·H)·(1 + bias) + ε), ε = σ·z with z ~ N(0, 1) by Box–Muller, redrawn every
  tick, σ in cents (`:694-706`). bias is 0 for every sampled agent (section 9).
- Messages: the agent reads the messages of the previous period of the same round from the bus
  (`:712-718`), drops its own, and sets posterior = ω·prior + (1 − ω)·mean(claims) (`:722-726`), floored at
  0 (`:731`). With no messages (period 1 of every round) posterior = prior.
- H (heuristic, `utility.js:249-336`) has weight 1 − α. At the baseline α0 = 1 so α = 1 for every agent in
  every round and H plays no part. With α0 < 1, note that the dividend mean in H pools all dividends since
  the agent's first round (`utility.js:289-295`), including dividends of the pre-swap asset.

"Prior Noise ON" in Plan I therefore means: ε ~ N(0, σ_i²) in cents, σ_i = σ0·e^(−γσ·k) (5.00, 3.70, 2.74,
2.03 for k = 0..3 at the defaults), added to the prior every tick. It is not the ±3% uniform jitter the
tooltip describes (section 13).

## 6. Messages

- Sent once per period, after the period's dividend, in ascending agent-id order (not shuffled)
  (`engine.js:447-462`). The period on the message is the period just ended.
- Content (`agents.js:1059-1112`): v = the agent's posterior at its last decision (`subjectiveValuation ||
  FV`, so a posterior of exactly 0 is replaced by FV). Every sampled agent is 'honest', so the claim is
  v·(1 + U[−1%, +1%]) (`:1069-1070`). The global deception flag is on (`main.js:222`), so the jitter is kept.
- Read in every tick of the next period (section 5). In period 1 of a round there is nothing to read.
- Trust scores are updated each period (`messaging.js:96-117`) but nothing in Plan I reads them: the
  posterior uses an unweighted mean.

## 7. The replacement step (end of round r − 1)

Order at the end of the last period of round r − 1 (`engine.js:221-283`):
1. final cash recorded (`:227`);
2. `roundsPlayed += 1` for every agent (`:237-240`);
3. `_round4Replacement()` (`:248-251`, `:323-392`): the pool is every agent not flagged as a fresh
   replacement (`:335-337`), i.e. all N at the first replacement. `treatmentSize = round(srr × N)`
   (`main.js:1527-1530`; 5 at N = 10 and srr = 50%, 50 at N = 100) are chosen by a Fisher-Yates shuffle with
   the engine RNG (`:341-346`). Each is replaced by a clone of its own spec with a new name
   (`:372-378`), `roundsPlayed = 0` and `replacementFresh = true` (`:380-381`). The name draw shuffles the
   unused-name pool with the engine RNG once per replaced agent (`:364-368`), so the replacement consumes
   engine draws.
4. if the post asset differs, it is installed (`:257-270`);
5. `_resetRound()` (`:406-426`): every agent's cash and inventory are rewound to its spec, and
   `onRoundStart()` resets per-round valuations (`agents.js:610-616`);
6. round++, period = 1, `lastPrice = null`, book cleared, asset state re-initialised (`:273-282`).

What a replacement inherits: the removed agent's endowment (cash, inventory), risk category, CRRA ρ,
narrative traits and id. What it does not: experience (k = 0). So the replacement changes only k.
Survivors keep k = r − 1 and keep their identity; everything else that could carry over (cash, inventory,
valuations) is reset for everyone. The replacement fires once per session, at r − 1 → r. In rounds after r,
the fresh agents have k = round − r and the survivors k = round − 1.

## 8. The transfer weight (`sessionAssetCorrAbs`)

`main.js:2081-2084` sets `ctx.sessionAssetCorrAbs = |r|`, where r = `_sessionAssetCorr()`
(`main.js:1504-1522`): 1 if pre and post ids are equal; otherwise the Pearson correlation of the two assets'
closed-form expected FV paths over t = 1..T (`expectedAssetFvPath`, `assets.js:517-542`: RW = flat 100, JC =
100 − 1.2(t − 1)); NaN (a flat path) becomes 0. From round r on, every agent with k > 0 uses
w·(trained) + (1 − w)·(novice) for α, σ and ω (`utility.js:191-205`). Before round r no blending.

|corr| for all 36 pairs (rows = pre asset, columns = post asset; signed value in brackets), from
`validation/model_facts.txt`:

| pre \ post | LD | CP | LG | CY | RW | JC |
|---|---|---|---|---|---|---|
| Linear Declining | 1.0000 [1] | 0 [0] | 1.0000 [−1] | 0.3774 [0.3774] | 0 [0] | 1.0000 [1] |
| Perpetual | 0 [0] | 1.0000 [1] | 0 [0] | 0 [0] | 0 [0] | 0 [0] |
| Linear Growth | 1.0000 [−1] | 0 [0] | 1.0000 [1] | 0.3774 [−0.3774] | 0 [0] | 1.0000 [−1] |
| Cyclical | 0.3774 [0.3774] | 0 [0] | 0.3774 [−0.3774] | 1.0000 [1] | 0 [0] | 0.3774 [0.3774] |
| Random Walk | 0 [0] | 0 [0] | 0 [0] | 0 [0] | 1.0000 [1] | 0 [0] |
| Jump/Crash | 1.0000 [1] | 0 [0] | 1.0000 [−1] | 0.3774 [0.3774] | 0 [0] | 1.0000 [1] |

Points an economist should see: the weight takes only three values (0, 0.3774, 1); Linear Growth and
Linear Declining are treated as perfectly similar because the absolute value is taken (r = −1), so
experience on a rising asset transfers fully to a falling one; every pair with Perpetual or Random Walk gets
0 because their expected paths are flat, yet Perpetual→Perpetual and RW→RW get 1. The weight depends only on
the two asset ids, never on what happened in the session.

## 9. Defaults at the site (checked against the live page at load, `validation/browser_validation.json`, `defaultChecks`: all true)

- N = 10 (`main.js:61`), all UtilityAgents (`mix`, `main.js:70`); R = 4, T = 20, 18 ticks per period
  (`main.js:48-55`); replacement round 4 (`main.js:161`); replacement rate 50% in all 10 batch slots
  (`main.js:1400, 1403`); assets: Linear Declining in every slot unless changed.
- Risk mix 33/34/33 (`main.js:214`) → at N = 10: 3 averse (ids 1-3), 4 neutral (4-7), 3 loving (8-10); at
  N = 100: 33/34/33 (`distributeRiskPrefs`, `agents.js:1177-1208`). ρ drawn uniformly inside the category
  (loving (−0.999, −0.001), neutral 0, averse (0.001, 0.999), `utility.js:44-48`).
- Endowments: cash uniform integer in [800, 1200], inventory uniform in {2, 3, 4} (`agents.js:1237-1242,
  1255-1261`), drawn once per session; every round restarts from them.
- Bias, deception, belief modes: every sampled agent has biasMode 'none', biasAmount 0, deceptionMode
  'honest', beliefMode 'plan' (`agents.js:1341-1345`). So Prior Bias has no effect in Plan I whether on or
  off. The site's default is ON (`main.js:91`); the paper says OFF; the runner uses OFF; the results are the
  same either way.
- Communication on, deception flag on (`main.js:220-223`); Prior Noise on (`main.js:92`).
- Experience: α0 = 1.00, γα = 0.15, σ0 = 5, γσ = 0.30, ω0 = 0.60 (`main.js:122-126`); Δω = 0.10 and k_max = 3
  are fixed in `utility.js:153-154`. ω is not capped at 1: with ω0 = 0.9 the schedule is 0.9, 1.0, 1.1, 1.2,
  i.e. a negative weight on the peer mean for veterans.
- Heuristic weights β = (0.5, 0.2, 0.2, 0.1) (`main.js:133-136`), inert at α = 1.
- The "extended" flags: `extendedConfig = {communication: true, deception: true}`; the body class
  `extended` is set whenever there are utility agents (`main.js:2099`), which is always.

## 10. Assets: reference FV, the agent's model value and what a share pays (`validation/model_facts.txt`, part 2)

| Asset | Reference FV_t | Agent's FṼ_t | Undiscounted expected dividends still to come in the round |
|---|---|---|---|
| Linear Declining | 5(T − t + 1): 100 → 5 | same | same as FV |
| Perpetual | 100 | 100 | 5(T − t + 1): 100 at t = 1, 5 at t = 20 |
| Linear Growth | (2 + 0.3t)/0.05: 46 → 160 | same | 103 at t = 1, 8 at t = 20 |
| Cyclical | (5 + 2 sin(2π(t − 1)/10))/0.05: 60..140 | same | 100 at t = 1, 3.82 at t = 20 |
| Random Walk | max(20, FV + N(0, 5²)), pre-sampled path | 100 always | path-dependent: d_t = max(0, FV_t − FV_{t+1}/1.05) |
| Jump/Crash | +2 (p 0.9) / −30 (p 0.1), floor 5, pre-sampled | 100 − 1.2(T − t + 1): 76.0 → 98.8 | path-dependent, same formula |

- Payouts: dividends are credited each period; at the end of a round the payoff is the agent's cash
  (`engine.js:227`, `logger.js:69`); shares are not redeemed and `terminalValue` in the asset states is
  never read. Only for Linear Declining is the reference FV the value of what a share pays inside a round.
  For Perpetual, Linear Growth and Cyclical the reference FV is a perpetuity value; a buy-and-hold share
  pays far less within the round (the Perpetual pays 5 per period on average and is worthless at the end).
- Jump/Crash: the agent's model value rises through the round (76.0 in period 1, 98.8 in period 20),
  while the expected reference FV falls (100 to 77.2). It is the expected path read backwards in time.
- RW and JC paths are drawn when the round starts from a seed built from (asset id, session, round, seed)
  (`assets.js:587-640`), not "lazily" as the tooltip says; `drawDividend` then never draws from the engine
  RNG for these two assets.

## 11. Unseeded randomness and cross-engine reproducibility

- No `Math.random()` affects a Plan I outcome once the seed is set (section 1). `ai.js` uses
  `Math.random()` (`ai.js:264, 267, 1278`) but only for Plans II/III.
- A finding from the validation: the result for a seed is defined only up to the JavaScript engine's
  floating-point library. Node 22.22.3 and Chrome 158 return different last bits for `Math.cos` (6 627 of
  200 000 arguments), `Math.log` (14 598) and `Math.exp` (36 364), never by more than 2.3e−16 relative
  (`validation/libm_check_output.txt`). In the 22 compared sessions this changed the last bit of a few
  dividends in 5 sessions and nothing else; prices, trades and the displayed mispricing were bit-identical.
  Nothing guarantees that a last-bit difference can never flip a decision (an EU tie, a cent rounding),
  so a seed run in another browser version may in rare cases diverge from the runner, and the paper's
  single-session numbers cannot be traced to a seed in any case (the seed was never recorded).

## 12. Other things that would surprise an economist

- The experience rule is a fixed function of rounds played; it does not depend on what happened in those
  rounds, on profits or on the asset (until the transfer rule applies).
- Trust is computed and logged but has no effect in Plan I.
- `ctx.sessionAssetCorrAbs` defaults to 1 in `updateBelief` if missing (`agents.js:679-681`); the site
  always sets it.
- The blend applies in every round ≥ r, also to fresh agents who have become experienced in rounds after r
  (k ≥ 1), and also in same-asset sessions (where w = 1 makes it a no-op).
- `tunables.valuationNoise` (0.03) and `biasAmount` (0.15) are passed around but do not enter any Plan I
  belief.
- The batch is fixed at 10 sessions; the "T2/T4" and "T20/T40" labels in comments are historical; the
  replacement count is round(rate × N).
- The CRRA utility is evaluated on mark-to-belief wealth (inventory valued at the agent's own posterior,
  `agents.js:762`), so risk attitude acts only through the 0.3 fill-probability gamble on passive orders and
  through wealth levels.

## 13. Where the code contradicts the site's own text (tooltips in `index.html`, and `platform/CLAUDE.md`)

| Text | Says | Code |
|---|---|---|
| tooltip α0 (`index.html:2716-2720`) | α0 = 0.40, novices put 60% on H | α0 = 1.00 (`main.js:122`) |
| tooltip γα (`:2721-2725`) | step from 0.40 to 1.00 in 4 rounds | α ≡ 1 from round 1 |
| tooltip σ0 (`:2726-2730`) | σ0 = 15¢ | σ0 = 5 (`main.js:124`) |
| tooltip Prior Noise (`:2706-2710`), CLAUDE.md:195-199 | uniform ±3% jitter, n = 0.03 | Gaussian, σ_i cents (`agents.js:701-703`) |
| tooltip Prior Bias (`:2701-2705`) | δ_i ∈ {−1, 0, +1} drawn at birth, β = 0.15 | every agent biasMode 'none' (`agents.js:1342`); toggle inert |
| tooltip session rates (`:2689-2695`) | rates in [10%, 50%], default 20% for sessions 1-5 and 40% for 6-10 | default 50% in all 10, range [10%, 100%] (`main.js:1397-1403`) |
| same tooltip | corr from a simulated pre-round path, stochastic assets draw one trajectory | closed-form expected paths, no RNG (`main.js:1487-1522`) |
| tooltip replacement round (`:2696-2700`) | survivors keep their cash trajectory | cash and inventory reset every round (`engine.js:414-419`) |
| tooltip β1 (`:2736-2740`) | Anchor reads the asset's current FV_t | Anchor = 100 for LD (5T), CP, CY, RW, JC; = model value for LG (`assets.js:86-353`) |
| tooltip Random Walk (`:2798-2803`) | path generated lazily one period at a time | pre-sampled at round start (`market.js:160-166`) |
| tooltip Perpetual (`:2780-2785`) | perpetual claim with terminal value 100 | no terminal value is paid |
| CLAUDE.md:31-32, assets.js:29-33 header | Linear Growth FV_1 ≈ 58.3, finite tail sum | FV_t = (2 + 0.3t)/0.05, FV_1 = 46, rising to 160 (`assets.js:161`) |
| CLAUDE.md:336-338 | FV_t = dividendMean × (T − t + 1) | Linear Declining uses 5, not `dividendMean` = 10 (`assets.js:67-69`) |
| main.js:139-147 comment | Plans II/III fall back to Plan I on API failure | they hold (`agents.js:899-914`) |

## 14. Points in the brief and plan that the code contradicts or qualifies

- PLAN A.1 (Jump/Crash model value "100 − 1.2 × remaining periods"): correct, and note that this value
  rises through the round (section 10).
- PLAN A.3: correct; the messages are the last-tick posterior with ±1% uniform jitter; a posterior of
  exactly 0 is sent as FV.
- PLAN A.4: correct; add that marketable orders also need cash ≥ ask or inventory > 0 at decision time, and
  that ties in expected utility go to hold.
- PLAN A.5: correct (ω uncapped; α capped at 1).
- PLAN A.6: correct; add that the weight takes only three values and that LD↔LG and LG↔JC get weight 1.
- PLAN A.7: correct; at the baseline the "null before the first trade" case never occurs (section 3).
- PLAN A.8: correct.
- BRIEF, "experience rule (alpha, sigma, omega)": at the baseline α is 1 in every round for every agent, so
  only σ and ω move with experience.
- Prior Bias OFF in the paper versus ON at the site: no consequence (section 9).
