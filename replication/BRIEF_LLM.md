# Brief and plan: sessions with language-model traders

Fixed on 2 December 2026, before any production session. It was written after a mechanics test with a mock model and three small pilots (eleven sessions, kept apart and not used in the results), and revised after a plan check by a model from another vendor and by a fresh-context reviewer. The section "What changed before production" lists the revisions.

## What was asked

The author decided on 2 December 2026 to pay for a proper rerun of the language-model traders. Version 7 of the paper reported one session per cell for the platform's Plan II and Plan III. Those sessions were run on a version of the platform in which such traders used the formula rule for at least seventeen of every eighteen decisions, so they say nothing about language models (paper, Section 7).

## Questions

1. What do the prompts, the parser and the order rule of the platform's Plan II and Plan III produce, as coded at commit `604ef12`, when every decision is the model's, over many sessions per cell?
2. The paper's main result for formula-defined traders is that the sign of mispricing follows the direction of the value: overpriced when it falls, underpriced when it rises, priced correctly when it is flat. Do language-model traders who are told the rules, the payoff and the fundamental value, and who choose their own prices, show that pattern? Does anything change once they are shown their earlier rounds?

## What reading the code showed (before any run)

- Under Plans II and III a trader sends one order per period, chosen from a menu: buy at the best ask, sell at the best bid, a bid at the best bid times x, an ask at the best ask divided by x, or hold, with x between 1.01 and 1.10. The book is emptied at the start of every period, and prompts are built against the empty book, where the bid is the reference value times x and the ask the reference value divided by x (`js/ai.js:1024-1033`); buying or selling at the best quote is never on offer. When a trader acts, its order is priced again against the book as it then stands (`js/agents.js:1032-1050`), so a second bid in the same tick is the first bid times its own x. Every bid is above the reference value and every ask below it, so any bid crosses any ask and the trade price is that of whichever side was waiting. Prices are therefore the reference value of the current period moved up or down by a chain of up to nine such steps, with the sign set by the share of bids among the orders and by which side waits. The menu contains no price that a trader sets from its own valuation. The first question is about the menu as much as about the model.
- In the two stochastic markets the history shown to an experienced trader is wrong: the block labelled with an earlier round shows the reference-value path of the current round, all twenty periods of it (`js/ai.js:494`, `539-556`; checked with a mock model). A trader in rounds 2 to 4 of a Random Walk or Jump/Crash session is thus shown the future path of the value. This is the platform as coded; for these two assets only round 1 can be read.
- A round pays its final cash. Of the six assets only Linear Declining has a reference value equal to what a share is expected to pay under that rule. A trader who is told the payoff rule cannot be tested on the other five.

## Arms

| Arm | Prompt | Order | Cells | Sessions per cell |
|---|---|---|---|---|
| L0 menu, random chooser | none | coded menu; a chooser that picks uniformly at random among the actions offered, hold included | 6 assets | 200 |
| L0m menu, matched chooser | none | coded menu; a chooser that picks at random with the shares of bid, ask and hold that the model showed in the same plan, asset and round | as L1 | 200 |
| L1 coded | `js/ai.js` unchanged (Plan III and Plan II) | coded menu (`js/agents.js` unchanged) | 6 assets x 2 plans | 10 |
| M1 formula traders | none (Plan I) | Plan I | 3 markets | 200 |
| L2 free | written in `run_session_llm.js` (see below) | BUY or SELL one share at a price the model chooses, or HOLD; the model also states the price at which it would be indifferent ("Value") | 3 markets x 3 models | 20, 20 and 5 |
| L2p free, second wording | as L2 without the words "laboratory", "experiment" and "participant" | as L2 | 3 markets, smallest model | 10 |

The three markets (`free_markets.js`) are payoff-consistent: with no discounting and no interest, the fundamental value is the expected payoff of a share held to the end of the round.

| Market | Per period, per share | After the last period | Fundamental value |
|---|---|---|---|
| falling | dividend of 10 or 0, equal odds | nothing | 100 down to 5 (the platform's Linear Declining asset, unchanged) |
| flat | dividend of 5 or charge of 5, equal odds | bought back at 50 | 50 |
| rising | holding cost of 10 or 0, equal odds | bought back at 105 | 5 up to 100 (the mirror of falling) |

The L2 prompt gives: the rules of the market; the dividend or charge; what a share is worth after the last period; the payoff (earnings are the cash at the end of the round, including the buy-back); the fundamental value of every period; the trader's cash and shares; for the current round the last-trade price, the dividend of each period and the trader's own trades; for each earlier round its last-trade prices and the trader's earnings.

All cells are the baseline of the paper: ten traders, four rounds of twenty periods, half of the traders replaced before round 4. Seeds start at 1 in every cell.

Models, fixed as dated snapshots: `gpt-5.4-nano-2026-03-17` for L1 (the platform's default model), L2 (20 sessions per market) and L2p; `gpt-5.4-mini-2026-03-17` (20 sessions per market) and `gpt-5.4-2026-03-05` (5 sessions per market) for L2. Request parameters are those of `js/ai.js`: temperature 0.4, at most 1,024 output tokens. In the pilots no model used reasoning tokens and no answer was cut off by the limit.

L2 is a particular treatment: the reference value is called the fundamental value, it is given for every period, and the value is asked for before the action. It is not a test of how language models price assets in general. A trader's "experience" in L2 is the summary it is shown; it has no memory of its own reasons, and every request starts afresh.

## Outcomes

A language-model trader sends at most one order per period, so a session has a few trades per period, or none, where a formula session has seventy. The platform's tick measure then carries one price across many ticks and periods. It is reported, and it is not a primary outcome.

L1, by cell and round, one number per session:
- RD over the periods that have a trade, and the mean over trades of (price - reference value) / reference value; both are conditional on trading and are reported with the number of trades and of periods with a trade;
- the counts of each action, the orders that could not be executed, the mean price of submitted bids and asks against the reference value, the side that was waiting in each trade;
- the same statistics of L0 and L0m beside them.

L2, by market, model and round, one number per session:
- the stated value against the fundamental value, divided by the mean fundamental value of the round as RD is: the mean signed difference (the primary outcome), the mean absolute difference, the share of stated values within one per cent of the mean value of the fundamental value, the share more than 25 per cent of the mean value away, the dispersion across traders within a period; the same by experience group;
- counts of BUY, SELL and HOLD; mean bid and mean ask against the fundamental value; the midpoint of the best bid and best ask of a period, over periods that have both; the number of trades and of periods with a trade; RD where there are trades;
- the same market under formula traders (M1) beside them.

Every table gives the share of requests that produced no decision (no answer, no action in the answer, or an order without a price) and the number of answers cut off by the output limit.

## Inference

The session is the unit. A cell's mean is reported with a 95 per cent interval from the t distribution over its sessions. "At the value" means that the interval of the mean signed difference lies inside plus or minus 2 percentage points of the mean fundamental value (about one cent); the margin is fixed here. Differences between rounds are paired by session. Under Plans II and III the traders draw no random numbers, so endowments, the order in which traders act and the spread draws are the same across cells for a given seed: differences between L1 and L0 or L0m, between plans and between markets are paired by seed on the seeds they share. Differences between models are paired by seed in the same way; the model's answers themselves are not tied to the seed. A statistic that needs trades is computed over the sessions that have them, and the number of such sessions is given.

## What each result would mean (written before the runs)

L1. If the L1 cells cannot be told from L0m on RD and on the trade mean, the model's contribution is its mix of bid, ask and hold, and the prices are the menu's. Differences across assets or rounds in L1 are read as differences in that mix.

L2, round 1 (conditional readings; none identifies a cause alone).

| What is seen | Reading |
|---|---|
| Stated values at the fundamental value in all three markets, small dispersion, few trades | Traders who are told the value adopt it; they agree, so they have little to trade. The sign pattern of the formula traders is absent: it belongs to traders who lean on the consensus. Consistent with Henning et al. (2025). |
| Stated values or quotes above the value in the falling market and below it in the rising one | The sign pattern appears without the formula. The reasons the model gives say whether it lags, miscalculates or anchors on prices. |
| The reverse pattern, or the same sign in all three markets | Not a lag behind the value. If stated values have that sign, a belief (for instance adding future payments to the value); if only quotes or prices do, a matter of which side asks for a premium. |
| Mean stated value at the value but a large share of far values | A minority of answers is far off; the absolute difference and the far share carry the result, and the reasons are read. |
| Stated values at the value but bids below and asks above it, no trades | Traders agree on the value and each asks for a margin; the market is silent. Price measures do not exist; stated values and quotes carry the result. |
| No trades because requests failed | Not a result: see the rule on sessions set aside. |

Rounds 2 to 4 are descriptive: whether stated values, quotes or the number of trades change once traders are shown their earlier rounds (paired difference of round 3 and round 1), and whether new and experienced traders differ in round 4.

## What may not change after the runs start

The arms, the cells, the seeds, the number of sessions, the models and their parameters, the prompts, the parser, the order rule of the free arm, the outcome definitions, the margin. Every session that finishes is reported. A session in which the provider gave no answer to more than five per cent of the requests is set aside as an infrastructure failure and run again; this rule is applied by the batch driver before the session is stored. A stored session in which more than five per cent of the requests produced no decision for any reason is flagged, and the tables are given with and without flagged sessions.

## Differences from the page

L1 runs the shipped prompts, parser and order rule under a schedule that the page does not have:

- L-a. The runner waits for all answers of a period before the next tick, so every trader acts on the first tick of every period on an answer made for that period. On the page the engine keeps ticking while answers are in flight: traders hold until answers land, an answer can land in a later period or round, and a late batch can overwrite a newer one. With answers that take longer than a period, the page also carries old prices against a moving value, which by itself puts prices above a falling value and below a rising one. The page's outcomes depend on network latency; the runner's do not.
- L-b. The random spread x is drawn from a generator seeded by session seed, round and period. The page uses an unseeded one.
- L-c. Requests go to the provider's own endpoint; the one written in `js/ai.js` cannot be reached by a script.
- L-d. The requests that the engine schedules after the last tick of a session are not sent.
- L-e. A request is retried up to 12 times (5 on the page), is abandoned after 180 seconds, and the number of requests in flight is bounded.

L2, L2p and M1 are variants written outside the engine files and are labelled as such wherever they appear. The buy-back of the flat and rising markets is not in the engine: the runner adds it when it reports a trader's earnings, and the prompt states it.

## What changed before production

- After the first pilot. The first draft of the L2 prompt said that wealth at the end of a round was cash plus shares valued at the fundamental value. That is not the engine's payoff, and in the pilot it led the smallest model to add the remaining dividends to the fundamental value. The prompt now states the payoff as it is.
- After the plan check (both reviewers).
  - The first draft ran L2 on four of the platform's assets. Three of them have a reference value that is not the payoff of a share, so the sign pattern could have come from the wording. L2 now runs on three markets built to be payoff-consistent, and formula traders are run on the same three (M1).
  - The parser reads a label only at the start of a line and takes the last one, accepts markdown and thousands separators, treats an order without a price as no decision, and keeps stated values of zero. Cash is shown rounded down. The prompt gained the dividends of the round and the trader's own trades.
  - Stated values are divided by the mean fundamental value of the round; the outcome list gained the absolute difference, the far share, the dispersion, the quote midpoint and the submitted order prices. The readings were made conditional and the reverse and mixed patterns added. The claim about the menu was restated. The defect in the history of the stochastic assets was found by a reviewer and is disclosed.
  - A matched-chooser benchmark (L0m) and a second wording of the L2 prompt (L2p) were added. Contrasts across cells are paired by seed.
  - The batch driver checks an experiment identifier before it reuses a session file, sets aside sessions with provider failures, assembles the whole grid whatever subset was launched, and applies its cap to the grid across invocations. Models are fixed as dated snapshots.
- For cost. L1 has ten sessions per cell, not the twenty first planned, because its prices are set by the menu and the money is better spent on L2; the three models of L2 share 45 sessions per market.

## Known failure modes and the check for each

| Failure | Check |
|---|---|
| The runner changes the Plan I path | smoke grid byte-identical after each edit (done) |
| Mechanics of the arms and markets wrong | `test_llm_mock.js`: requests, parsing, trade timing, identical rerun, value paths, dividends, buy-back, wording of the variants, parser cases (done) |
| The falling market differs from Linear Declining | the M1 rows of the falling market equal the baseline cell of grid G1 |
| Rate limits make traders silent | retries; sessions with provider failures set aside and run again |
| The tick measure read as mispricing when it is stale prices | not a primary outcome; number of trades reported |
| A result of the menu read as the model's | L0 and L0m beside L1 |
| A result of the wording read as the model's | L2p; three models |
| Sessions of different settings or code mixed | experiment identifier in every session file |
| Paying twice after an interruption | finished sessions are skipped on restart; an interrupted session is paid again |
| Overspending | a cap on each grid, counted across invocations; the caps sum to 190 US dollars |

## Cost

Pilots, per session of 800 requests: 0.46 dollars for the coded arm with the nano model; for the free arm 0.23 (nano), 0.82 (mini) and about 2.6 (`gpt-5.4`) at the list prices of 2 December 2026. Planned: L1 120 sessions, about 55 dollars (cap 62); L2 nano 60 sessions, about 14 (cap 17); L2 mini 60 sessions, about 49 (cap 56); L2 `gpt-5.4` 15 sessions, about 39 (cap 46); L2p 30 sessions, about 7 (cap 9). L0, L0m and M1 cost nothing. The pilots cost about 5 dollars.

## Not done

Human sessions. Other providers' models. Treatments other than the baseline. Language-model traders on the platform's other five assets under a stated payoff rule, which those assets do not support.

## Stopped on 2 December 2026 (added after the runs)

The author stopped the paid runs on the evening of 2 December 2026, for cost, before the planned numbers of sessions were reached. Nothing was stopped on account of a result: sessions are launched in the order of their seeds, cell by cell, so every cell keeps its first seeds. The remaining sessions have not been run, and the paid runner is switched off in this folder (file `NO_PAID_RUNS`).

Sessions kept (all that had finished; every one is reported):

| Arm | Planned per cell | Run per cell |
|---|---|---|
| L1 coded, nano | 10 | 2 |
| L2 free, nano | 20 | 6, 6 and 5 (falling, flat, rising) |
| L2 free, mini | 20 | 11, 11 and 10 |
| L2 free, `gpt-5.4` | 5 | 5 (complete) |
| L2p free, second wording, nano | 10 | 6 |
| L0, L0m, M1 (no model) | 200 | 200 (complete) |

What this changes. With two sessions per cell the L1 intervals by asset are wide, and L1 is read through its comparison with the matched chooser and through the pooled numbers. The L2 statements about stated values rest on thousands of answers per cell and are little affected; statements about differences between rounds or between new and experienced traders rest on five to eleven sessions and are descriptive. The result check by a fresh reviewer and by a model from another vendor, planned for these runs, was not done, on the author's instruction.

About 0.8 per cent of the requests received no answer from the provider after retries, during a network interruption on the evening of the runs (at most 2.9 per cent in a session, so no session was set aside). The traders concerned held in those periods.

The cost per session at list prices was within about a tenth of the pilot estimates in the section "Cost" above.
