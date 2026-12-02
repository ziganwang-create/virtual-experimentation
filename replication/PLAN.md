# Analysis plan for version 8, second draft (to be reviewed before any production run)

Read `BRIEF.md` first. The simulator source that matters is in `code/`. This draft already takes in one outside review; it is shown to you without that review so that your reading is independent.

## A. How I read the model as coded (please check this against `code/`)

Plan I agent (`agents_UtilityAgent_lines525-1116.js`: `updateBelief`, `evaluate`, `decide`, `communicate`; `engine.js`; `market.js`):

1. Model value FV~: the asset's `modelBasedFV(period)`. For Linear Declining, Perpetual, Linear Growth and Cyclical it equals the reference FV of the period. For Random Walk it is the constant 100 while the reference FV follows a random walk with a floor at 20 that the agent's valuation never uses. For Jump/Crash it is 100 - 1.2 x (remaining periods) while the reference FV starts at 100 and moves +2 (prob. 0.9) or -30 (prob. 0.1) each period, floor 5.
2. Prior = max(0, alpha_i x FV~ + (1 - alpha_i) x H + eps), eps ~ N(0, sigma_i^2), sigma in cents, redrawn every tick. In the baseline alpha0 = 1, so the heuristic H has zero weight for every agent in every round.
3. Posterior = max(0, omega_i x prior + (1 - omega_i) x m), m the mean of the valuations the other agents broadcast at the end of the PREVIOUS period of the same round (their last-tick posterior, times a jitter of plus or minus 1%). In period 1 of a round there are no messages and the posterior is the prior.
4. Orders: expected-utility comparison of hold, buy at best ask, sell at best bid, a passive bid at v x U[0.98, 1.01], a passive ask at v x U[0.99, 1.02] (fill probability 0.3 in the comparison), v the posterior; prices rounded to cents; one share per order. Cash and inventory are checked when an order is submitted, not when a resting order executes, and resting orders reserve nothing; the book is cleared at each period end. So short positions and negative cash can occur.
5. Experience (`utility.js`): alpha_i = min(1, alpha0 + 0.15 k), sigma_i = sigma0 x exp(-0.3 k), omega_i = omega0 + 0.1 x min(3, k), k = rounds played. The rule does not depend on what happened in those rounds. omega is not capped at 1: with omega0 = 0.9 the schedule is 0.9, 1.0, 1.1, 1.2, which puts a negative weight on the peer mean.
6. Cross-asset transfer (`utility.js` `experienceEffective`; `main_sessionAssetCorr_lines1465-1530.js`): from the replacement round on, a trained agent's (alpha, sigma, omega) are a weighted average of its trained values and the novice values, with weight |corr| on the trained values; corr is the Pearson correlation between the two assets' "expected" FV paths as the code builds them (0 when either path is flat, 1 for the same asset).
7. Price history has one entry per tick: the last trade price of the round so far (it persists across ticks and periods without trades and is empty until the first trade of a round) and the reference FV of the current period. The displayed mispricing of a round is the mean over those entries of (P - FV)/FV (`ui_mispricingByRound_lines2080-2120.js`).
8. Payouts: a share pays the period dividend; at the end of a round the payoff is final cash; no terminal value is redeemed. Only for Linear Declining is the reference FV the expected sum of the dividends still to be paid in the round. For the other five assets the reference FV is a path the code posits (a perpetuity value or a simulated path), not the value of what a share pays inside a round.

## B. Conjectures, to be tested by the runs

- C1 (belief inertia, a statement about beliefs). With alpha = 1, exact reports, no floor binding and a common omega, the mean posterior obeys V_t = omega x FV_t + (1 - omega) x V_{t-1}, V_1 = FV_1. The gap D_t = V_t - FV_t then obeys D_t = (1 - omega)(D_{t-1} + FV_{t-1} - FV_t), D_1 = 0. For a linear path with per-period change -g: D_t = g(1 - omega)[1 - (1 - omega)^(t-1)]/omega. Sign: positive when FV falls, negative when it rises, zero when flat; smaller in size when omega is higher; sign reversed when omega > 1. With mixed omega the recursion is run agent by agent.
- C1b (from beliefs to prices). Round-level displayed mispricing = belief gap + (price - mean belief) + staleness (an old price against a new FV). The second and third terms are measured, not assumed zero.
- C2 (experience). In Plan I the fall of mispricing over training rounds is the assumed schedule of omega and sigma passed through C1 and C1b. Which of the two parameters carries it is tested, not asserted.
- C3 (metric and the Cyclical asset). Dividing each gap by the current FV weights the trough of the cycle more than the peak. Under RD (deviation over the mean FV of the round) the positive mispricing of the Cyclical asset should shrink but, over a finite round that starts with D_1 = 0, need not vanish.
- C4 (cross-asset transfer). The rule in A6 sets parameters, not prices. Conjecture: for a fixed test asset, mixed-round mispricing is a monotone function of the weight |corr|, so Table 4 of version 7 is that rule plus sampling variation.
- C5 (Random Walk, Jump/Crash). Mispricing = (model value - reference FV) + (belief - model value) + (price - belief), and the first term dominates. To be shown by the decomposition, not by matching one percentage.
- C6 (mixed round of the Cyclical asset above round 1 in version 7). Unexplained by C1 to C4; may be sampling noise. If it survives 200 sessions, candidate explanations are tested with logged constraint activity.

## C. Production runs (Plan I, 200 seeded sessions per cell, seeds 1 to 200, fixed in advance)

Gate: no production run before the runner reproduces the website's per-round numbers for the same seed, across several seeds, a deterministic asset, a stochastic asset and a cross-asset session with replacement.

Frozen for all cells unless the cell says otherwise: T = 20 periods, the site's default ticks per period, endowments, risk composition, communication and reporting modes, exactly as the site sets them at the paper's baseline (listed in the runner's notes with file and line).

- G1. Same-asset cells of Table 1: six assets x eleven parameter rows (baseline; N = 100; R = 6, r = 6; R = 8, r = 7; replacement rate 40, 30, 20%; alpha0 = 0.9, 0.8; omega0 = 0.9; sigma0 = 10). The rows R = 6 and R = 8 change training length and replacement round together and are labelled as joint schedule changes.
- G2. Table 4: all 36 training/test pairs at the baseline, with the transfer rule as coded.
- G3. Experience composition: for each asset, replacement rate 0, 10, ..., 100% in the test round.
- G4. Variants, each labelled as a behavioural variant and implemented in the runner without editing engine files:
  (a) transfer weight forced to 0, 0.25, 0.5, 0.75, 1 for every training/test pair (alternative rules, not bounds);
  (b) crossed design for C2: omega schedule on/off x sigma schedule on/off (off = held at the novice value in all rounds), alpha = 1, noise on;
  (c) omega held at 0.5, 0.6, ..., 1.0 for all agents in all rounds (dose-response against C1);
  (d) peer messages off;
  (e) valuation noise off (expect few or no trades when beliefs are identical; the missing-price rate is reported);
  (f) for Random Walk and Jump/Crash, model value set to the current reference FV;
  (g) a reservation-enforcing variant in which an agent cannot have more resting asks than shares or more resting bids than cash covers.
- Common random numbers: variants of a cell use the same seeds, so that differences are paired.

## D. What is logged per session, round and period

Displayed mispricing (original); the same over trade prices only; the mean of (P - FV)/P; RD and RAD from period volume-weighted mean trade prices over |mean FV| of the round, periods without trades counted and skipped; mean prior and mean posterior across agents per period (averaged over ticks) by experience group; number of trades and volume; share of ticks whose price is older than the current period (staleness); number of agent-ticks with negative inventory or negative cash; share of ticks with no price; the transfer weight applied; realised dividends.

## E. Statistics

Unit of observation: one session. Cell statistics: mean, standard deviation, 95% interval (normal approximation; for Random Walk and Jump/Crash also median, interquartile range and a bootstrap interval), share of sessions with positive mispricing, number of sessions with a price. Contrasts between cells that share seeds: paired differences by seed with a paired interval. Contrasts across rounds within a cell: paired by session. Headline contrasts are fixed now: (i) sign of round-1 mispricing by asset; (ii) round 3 minus round 1, same asset; (iii) mixed round against round 3 and against round 1; (iv) mixed-round mispricing as a function of the experienced share; (v) cross-asset against own-asset training for each test asset; (vi) original measure against RD for the Cyclical asset. Everything else is reported as descriptive. Monte Carlo precision is reported as the standard error of each cell mean.

The analytic recursion is compared first with logged beliefs, then with prices, period by period.

The April 2026 single sessions of the LLM plans (Tables 2 and 3 of version 7) are not rerun. Each number is placed in the Plan I distribution of the same cell as a description, after checking that the engine version, the measure and the settings match; no inference about the LLM agents is drawn from it.

## F. Tables and figures planned

T1 asset environments as coded: reference FV path, the agent's model value, dividends, and whether the reference FV equals the value of in-round payouts. T2 baseline same-asset results by round: original measure, trade-only measure, RD, RAD. T3 decomposition: belief gap predicted, belief gap logged, price minus belief, staleness. T4 treatments against baseline (paired). T5 mixed-round mispricing by share of experienced traders. T6 the 6 x 6 training/test matrix beside the kernel weight, and the weight-response runs. T7 channel variants. T8 Random Walk and Jump/Crash: the three-term decomposition, original and FV-observed. T9 the LLM single sessions beside the Plan I distributions. T10 published human experiments by FV regime beside the virtual results.
F1 FV paths. F2 mean price and mean belief paths against FV with bands. F3 predicted against simulated mispricing. F4 dose-response in omega. F5 experienced-share curves. F6 transfer matrix. F7 measures side by side.

## G. Human evidence (rule fixed before reading the results of the runs)

Included: published human-subject double-auction or call-market experiments in the Smith-Suchanek-Williams tradition that vary the path of the fundamental value across treatments and report a signed mispricing measure by treatment. For each: the FV path, whether a terminal buy-back makes it payoff-consistent, the measure and its value by treatment. Comparison is on sign and ordering across FV regimes only, with the measure matched as closely as the papers allow. No claim is made that this validates the experience rule or the transfer rule.

## H. Claim-by-claim map (how each headline claim of version 7 will be treated)

| Claim in version 7 | What the code does | Evidence that will be reported | Wording allowed |
|---|---|---|---|
| Linear Declining bubbles; Linear Growth is undervalued; Perpetual is close to FV | C1 with lagged peer blending | T2, T3 | "follows from belief inertia in the model"; a result about the model, with the sign pattern compared with human experiments |
| Cyclical bubbles | C1 plus the measure | T2 with RD, F7 | stated with the measure named |
| Experience reduces bubbles | assumed schedule of omega and sigma | G4(b), G4(c) | "assumed", with the attribution to omega or sigma as measured |
| Experienced share needed to stabilise | composition of the assumed types | T5 | a property of the model |
| Experience is asset-specific | the |corr| rule | T6, G4(a) | "under a transfer rule proportional to |corr|" |
| Random Walk and Jump/Crash are non-learnable | model value ignores the reference FV | T8 | a statement about the information the agents use |
| Results are the same across the three agent types | the LLM prompts state the same framework and parameters; one session per cell | T9 | "single sessions"; no robustness claim |

## I. Questions for the reviewer

1. Is section A a correct reading of the code? Name any line that contradicts it.
2. Does the plan answer the four questions of the brief? What does it fail to answer?
3. Is any planned comparison invalid (unit of observation, dependence, a measure that builds in the answer, a variant that changes more than one thing)?
4. Which conjecture in B is most likely wrong, and what run would show it?
5. What would a referee at a top economics or finance journal say is still missing, and which of those gaps can be closed with simulation alone?
