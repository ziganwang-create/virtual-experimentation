# Brief and plan: a second provider's model, and a consensus treatment

Fixed on 3 December 2026, before any session of this grid. No pilot was run with a model. A first draft was checked by a reviewer who had not seen the design; the section "What changed after the plan check" lists what the check changed. The mechanics were tested with mock models (`test_llm_mock.js`, sections "consensus", "budget" and "provider"), and the analysis was written and run on sessions with a planted answer before any real session (`make_mock_sessions.js`, `analysis/tables_deepseek.py`). This brief extends `BRIEF_LLM.md`; definitions that are not repeated here are those of that file.

## Why

Two limits of the language-model sessions of 2 December 2026 (paper, Section 7) can be reduced at small cost.

1. All three models came from one provider.
2. The formula traders of the paper are inert because they put weight on what the others believed a period ago, although they know the value. The language-model traders of the free arm were never shown what the others believed. They were shown prices, and there were almost no trades. That arm says that a trader who is handed the value states the value. It does not say whether such a trader would lean on a stale consensus if it saw one.

## Questions

- Q1. Do the results of the free arm hold for one model of another provider: stated values at the fundamental value in all three markets, few trades, and no share of answers that count the remaining payments twice (two of the three earlier models) or some (the third)?
- Q2. A trader who is told the value of every period is also shown, each period, the average of the values that five of the others stated in the period before. Does its stated value move toward that number?

Q2 is a narrow question. The number is redundant for a trader who uses the value it is given. The question is whether this model, in the informational position of the paper's formula traders, ignores a redundant cue about what others think or leans on it.

## Design

One grid, `d12_free_deepseek`, six cells, three sessions per cell (seeds 1 to 3), 18 sessions.

| Arm | Prompt and order rule | Cells |
|---|---|---|
| baseline | the free arm of `run_session_llm.js`, unchanged: the system prompt and the first-period requests built by the present code equal those stored with the sessions of 2 December 2026 (checked on five stored sessions) | falling, flat, rising |
| consensus | the same, plus one paragraph in the system prompt ("What the others think") and, from the second period of a round on, one line in each request: "Average of the values that five of the other participants, drawn at random, stated in period t-1: X cents." | falling, flat, rising |

The number X. For each trader and period, five of the other nine traders are drawn with a generator seeded by session, round, period and trader. X is the mean of the values those five stated in the period before, rounded to a whole cent. Only values that count in the outcomes enter (a usable answer with a value of zero or more); if fewer than five of the others stated one, all that did are used, and the line says how many; if none did, the line reads "No average is available for period t-1." A trader's own value never enters its own number. The draw does not depend on any answer. It is made in both arms: in the baseline arm the number is stored with the request and not shown. That stored number is the placebo of the analysis. The paragraph in the system prompt says what the number is and does not say what to do with it.

Why five at random and not all nine. When different traders of a period are shown different numbers by chance, the weight a trader puts on its number can be told apart from everything the ten traders share in that period. With one number for all it cannot (see "What changed after the plan check").

The two arms run in one invocation, seed by seed, so the baseline and the consensus session of a seed and market run side by side. Seeds 1 to 3 are the first seeds of the earlier free-arm grids: endowments, dividend draws and the order in which traders act are the same in both arms and in the sessions of the three earlier models with the same seed and market.

Model: `deepseek-flash` through the provider's own address, as entered in `platform/js/ai.js` (provider `deepseek`). The name is an alias, not a dated version; the provider's documentation of 3 December 2026 says it is served by DeepSeek-V4.1-Flash-1017. The model name and the system fingerprint returned with each answer are stored. Thinking mode is switched off (`thinking: {type: "disabled"}`), because the documentation says temperature has no effect in thinking mode. Temperature 0.4 and at most 1,024 output tokens, as in the earlier sessions. The documentation gives a default temperature of 1.0 and no statement on how its scale compares with another provider's, so the dispersion of answers is not comparable across providers; the sign and size of the mean are. All other settings (ten traders, four rounds of twenty periods, half of the traders replaced before round 4, retries, time limit) are those of `BRIEF_LLM.md`.

## Stop rules

The batch starts no further session, and says why, if (a) the provider returns a second model name within the grid, (b) an answer carries reasoning tokens or reasoning content although thinking is switched off, (c) more than one answer in a hundred of a session is cut off by the length limit, or (d) a request is refused by the spending cap. Sessions already finished are kept and reported; the set-aside rule for sessions with provider failures is that of `BRIEF_LLM.md`.

## Outcomes

By arm, market, session and round, and for the four rounds of a session together (`analysis/tables_deepseek.py`):

- the stated value against the fundamental value, divided by the mean fundamental value of the round (as in `BRIEF_LLM.md`); the share of stated values within one per cent of the mean value of the fundamental value; the share more than 25 per cent of the mean value away ("far");
- two named patterns, counted among the stated values: "counted twice" (the fundamental value plus or minus the expected payments still to come, within a cent; the rule of 2 December, now fixed in advance) and "value of an earlier period" (the stated value equals the fundamental value of an earlier period of the round, and is not counted twice; in the last period of a round the two patterns coincide, and the answer goes to "counted twice");
- counts of BUY, SELL and HOLD, trades per round, requests without an answer, answers cut off.

For Q2:

- Primary: the difference in the stated value between the consensus session and the baseline session of the same seed and market, over the four rounds together; also by round, and without the answers counted twice.
- Secondary: the weight on the number. For an answer of trader i in period t >= 2 let g be the stated value minus the fundamental value of the period, c the number X minus the fundamental value of the period, and g1 the trader's own g of the period before. All three are demeaned within session, round and period. The weight is the coefficient on c in the regression of g on c and g1, per session and market, computed without far answers. It is computed in the consensus arm (number shown) and in the baseline arm (number stored, not shown), and the reported weight is the first minus the second, paired by seed. Where every trader of every period was shown the same number, the weight is not defined and is reported as such.

What the estimator does on sessions with a planted answer (four rules, three seeds, both arms; `make_mock_sessions.js`): traders of whom one answer in ten counts twice and who never read the number give a net weight of 0.00 in every session; the same traders with a true weight of 0.4 on the number give 0.36 to 0.40; traders who all state the value, or all state the value of the period before, give no defined weight and no difference between the arms.

## Margins and readings (written before the run)

The session is the unit and there are three per cell. Tables give the mean and the three session values. No interval and no test is reported. A statement holds only if it holds in each of the three sessions.

- "At the value": the stated value of each of the three sessions is within 2 percentage points of the mean fundamental value (the margin of `BRIEF_LLM.md`, applied here session by session, where that file applied it to an interval over five to eleven sessions).
- "No shift": each of the three paired differences is within 2 percentage points.
- "Shift": the three paired differences are beyond 2 points and of one sign, and remain so without the answers counted twice.
- "Weight zero": the net weight is within 0.10 of zero in each session. "Leans": it is at least 0.20 in each session.

| What is seen | Reading |
|---|---|
| Q1: baseline at the value in the three markets, at most a handful of trades per round, counted-twice share near zero | the first two results of the free arm hold for one model of a second provider |
| Q1: a counted-twice share of several per cent in the falling or the rising market | the miscount occurs in a second model family |
| Q1: stated values above the value in the falling market and below it in the rising one, and a share of "value of an earlier period" that accounts for it | this model states stale values from the table where the other three did not |
| Q2: no shift in any market; weight zero where it is defined | shown a lagged average of what others stated, together with the value itself, this model does not lean on the average |
| Q2: shift up in the falling market and down in the rising one, and the model leans by the weight | this model responds to the number shown and, with a value that moves, its stated values then trail the value in the direction the paper's formula traders do. The weight is set beside the 0.4 that the platform gives a trader with no experience, round 1 against round 1 |
| Q2: shift without a weight that leans, or a weight that leans without a shift | reported as such; not read as leaning |
| Q2: weight not defined (every trader shown the same number in every period) | then the stated values are the same within every period, the primary outcome carries the result, and it is "no shift" unless the two arms differ |

A weight that leans says that the model responds to the number shown. It cannot say why: the paragraph and the line may signal to the model that the number matters. A control line of the same form with an irrelevant number would separate the two; it is not run here.

## What may not change after the run starts

The arms, the cells, the seeds, the number of sessions, the model and its settings, the prompts, the parser, the order rule, the draw of the number, the outcome definitions, the margins, the stop rules. Every session that finishes is reported.

## Not covered

More than one model of this provider. Thinking mode. More than three sessions per cell. A number set by the experimenter. A control line with an irrelevant number. Traders who are not given the fundamental value. The platform's own Plan II and Plan III with this model. Human sessions.

## Cost

Estimate from the token counts of the sessions of 2 December 2026 (about 770,000 prompt and 70,000 completion tokens per free-arm session), the provider's peak-hour list prices of 3 December 2026 for this model (0.30 US dollars per million input tokens without a cache hit, 1.20 per million output tokens), no cache hit, and a margin of 25 per cent for a different tokeniser and a slightly longer request: 0.42 US dollars per session, 7.6 for the 18 sessions.

The cap is enforced by the code and not by the estimate. `run_session_llm.js` does not send a request when what the grid has spent, what the requests in flight could cost at most and what this request could cost at most would together pass the cap; what has been spent is kept in a ledger beside the script and survives a restart; a request whose fate is unknown is counted at its worst case. `batch_llm.js` refuses the grid unless a local approval file names it with a cap, the hash of the grid file and the prices.

## What changed after the plan check

A reviewer who had seen no result read the first draft of this brief and the code, and ran probes with mock traders (`paper_v8/notes/review_deepseek_plan.md`). The first draft had three grids (the baseline arm, a consensus arm that showed every trader the average of all nine others, and the platform's own Plan III with one session per asset) run one after the other.

- The weight. The first draft took the slope of g on c without a constant. The reviewer showed with mock traders who never read the number that this slope comes out between 0.2 and 0.5 when some answers count twice or state a stale value, because such answers move g and c together. The number is now the mean of a random five, the regression is within period with the trader's own lagged value, the baseline arm supplies a placebo, and the estimator was run on planted answers before the run.
- The primary outcome for Q2 is the paired difference between the arms, which needs no regression.
- The readings. Double counting and stale values give the sign pattern of leaning; the readings now require the shift to survive without the answers counted twice and the weight to pass its margin. Statements about people were removed: no outcome here bears on them. The flat market is no longer called a placebo for leaning.
- One grid and one invocation, interleaved by seed, with a stop rule on the served model, because the model name is an alias.
- The values that enter the number are those that count in the outcomes. The number stored is the number shown. The line for a period without values no longer says that nobody stated one.
- The spending cap did not hold in the first draft: a first wave of sessions started before any cost was known, a price that was not a number switched the cap off, and spending was forgotten on a restart. The cap is now checked before every request, prices must be positive numbers, and a ledger keeps the count.
- The grid with the platform's own Plan III was dropped: with one session per asset and a matched chooser built from the same session, agreement is close to built in.

## Run on 3 December 2026 (added after the run)

All eighteen sessions were run, in the order of their seeds with the two arms side by side: 14,400 requests, every one answered, none with reasoning tokens or reasoning content, none cut off, no session set aside, no request refused by the cap. The provider returned the model name `deepseek-flash` and one system fingerprint throughout.

Three things happened that the plan does not describe.

- A first attempt stopped before any session was complete. On the machine used, Node's global `fetch` timed out on most first connections to the provider, and the runner counted each failed attempt at its worst-case cost. The runner now sends real requests through `node:https` with a keep-alive agent, and a request that was never written to the socket is counted at zero. The requests themselves are unchanged. A few hundred requests of that attempt did reach the provider; their answers were not kept, because a session is stored only when it ends.
- With the average shown there are fewer trades in eight of the nine pairs of sessions. Trades per round were not an outcome for Q2; the paper reports this as an observation.
- The analysis of where disagreement comes from (`analysis/heterogeneity_llm.py`, `analysis/disagreement_trade.py`) was written after the answers of 2 December had been read.

Readings by the rules above. Q1: the baseline arm is at the value in all three markets (every session within 0.5 percentage point), with no answer counted twice and between none and 12 trades per round. Q2: "no shift" in all three markets (paired differences between -0.19 and +0.25 point); the net weight is not defined in the flat market and is between -0.59 and 0.00 in the others, which the rule leaves unclassified.

No reader other than the author of the scripts has recomputed these numbers.

## Pilot E1: the value is not given (written on 3 December 2026, before it ran)

Why. Traders of one model who are handed the fundamental value state it and do not disagree, so a design with language-model traders alone needs a source of disagreement. One candidate is to let traders work the value out themselves.

Question. Given the rules of the asset (dividend or holding cost, what a share is worth after the last period, the definition of the fundamental value) and not its numbers, does `deepseek-flash` state the fundamental value?

Design. Grid `e1_value_not_given_pilot`: the free arm with `valueGiven: false`, which leaves out the two lines with the value table and the value of the period and changes one sentence of the system prompt (`test_llm_mock.js`, section "value not given"). Falling and rising market, one session each, seed 1, everything else as in the baseline arm of `d12_free_deepseek`, so each session has a twin with the value given and the same seed.

Outcomes, by market, round and experience (new or shown earlier rounds): the share of stated values at the fundamental value, the share far from it, the two named patterns (counted twice, value of an earlier period), the spread of stated values within a period and the share of periods in which all ten agree, trades per round, and whether trades go with disagreement (`analysis/heterogeneity_llm.py`, `analysis/disagreement_trade.py`).

What it decides. It is a pilot of two sessions and supports no statement beyond "in these two sessions". If the traders state the value as before, withholding the table is not a source of disagreement for this model, and the next design must mix models or wordings. If they err, the kind of error and whether it differs between traders with and without earlier rounds say what a full design should vary. Round 4 of each session mixes five new traders with five who are shown three earlier rounds, so the pilot also gives a first look at experience as a source of disagreement.

Cost. At most 0.6 US dollars at peak list prices for the two sessions; the driver enforces it.

## Pilot E1: what the two sessions show (added after the run, 3 December 2026)

Both sessions ran in full (1,600 requests, all answered). By round, `analysis/pilot_e1.py`, beside the twin sessions with the value given:

- Falling market: 33 to 86 per cent of the stated values are at the fundamental value; 357 of the 359 others are exactly 5 cents below it, the value of the next period (the trader leaves the current period out of the count). All ten traders agree in 15 to 65 per cent of the periods of a round (95 to 100 in the twin). Trade prices are 3 to 8 per cent of the mean value below the fundamental value.
- Rising market: 26 to 48 per cent at the value; 411 of the 538 others are exactly 5 cents above it; 9 to 25 per cent are far above it, where the trader adds the remaining holding costs to the buy-back price instead of subtracting them. All ten agree in 0 to 15 per cent of the periods (85 to 100 in the twin). There are 17 to 30 trades per round (8 to 11 in the twin), at prices 39 to 90 per cent above the fundamental value.
- In round 4 the traders who are shown earlier rounds are at the value less often than the new ones (falling 46 against 70 per cent, rising 28 against 36).

So for this model withholding the numbers is a source of disagreement, trade and mispricing, with signs opposite to those of the formula traders (a falling value undervalued, a rising one overvalued). This is two sessions; it decides that a full design is worth an estimate, and nothing more.

## Plan E2: experience as a source of disagreement (written on 3 December 2026; approved by the author on 4 December 2026)

Why. In the pilot the traders who are shown earlier rounds state the value less often than new ones, the reverse of what experience does to human traders. One session per market cannot separate that from chance. The platform's own design answers it: the share of new traders in round 4 is a setting (`srr`), and in round 4 experienced and new traders face the same market in the same periods.

Question. With the numbers of the value withheld, do traders of `deepseek-flash` who are shown their earlier rounds state the fundamental value less often than traders who are new, and do disagreement, trade and the deviation of prices in round 4 move with the number of experienced traders?

Design. Grid `e2_experience_composition` (`analysis/make_e2_grid.py`): the cells of pilot E1 with 0, 3, 7 or 10 of the ten traders of round 4 new, falling and rising market, seeds 1 and 2, 16 sessions. The two pilot sessions (five new, seed 1) are the middle point. A dry run with the mock model gives the intended shares of new traders in round 4 (0, 0.3, 0.7, 1) and none in rounds 1 to 3.

Outcomes. (a) In round 4 of each mixed session, the share of stated values at the fundamental value among experienced and among new traders, and the two named errors (value of the next period, costs added). (b) By session, in round 4: the share of periods in which all ten agree, trades, and the deviation of trade prices from the value, against the number of experienced traders.

Yardstick for chance. Rounds 1 to 3 have the same design in every cell of a market and seed (same traders, same endowments, no new traders), so their differences across the four cells are what repeated sessions give when nothing differs. A difference in round 4 counts only if it is larger than the largest of those differences for the same outcome.

Readings, fixed before the run. (a) "Experience lowers accuracy" if experienced traders are at the value less often than new ones by 10 points or more in at least four of the five mixed sessions of a market (two compositions, two seeds, and the pilot); "raises" for the reverse; otherwise "no difference shown". (b) "Moves with composition" if the means of the four compositions are ordered and the gap between all-experienced and all-new passes the yardstick; otherwise "not shown". With two sessions per point (b) is a description and is reported as one.

What may not change without the author. The model, the prompt, the markets, the compositions, the seeds, the outcomes and the margins above. Stop rules as for `d12_free_deepseek`.

Cost. 12,800 requests; a cap at peak list prices is set with the author before the run and enforced by the driver.

## Plan E2: what changed after the plan check (written on 4 December 2026, before the run)

A reviewer who had not seen the purpose beyond the plan read the plan, the grid, the runner and the engine, and ran the grid with the mock model. The grid is as the plan says (0, 3, 7 and 10 new traders in round 4, none before; the composition setting changes nothing else; endowments and the draws of rounds 1 to 3 are the same in the four cells of a seed; a new trader takes the number and the endowment of the one it replaces). Seven findings; none changes the grid, the model, the prompt, the outcomes or the margins. What changes is how the readings are made and worded.

1. *The yardstick of (b) leaves out a source of chance.* The step that replaces traders takes draws from the engine's one random stream, so in round 4 the four cells of a seed differ in the draws of dividends or costs and in the order of the traders, which they do not in rounds 1 to 3. On mock sessions, which have no effect of experience, reading (b) as planned returned "moves with composition" for trades in the falling market. Change: a second yardstick is added, the largest difference between the two sessions of one composition in round 4 (they differ in the same things), and "moves with composition" now needs the four means strictly ordered and the gap between all experienced and all new larger than both yardsticks. The reading as planned is reported beside it.
2. *What "experienced" means here.* The two groups differ in one block of the request: for each earlier round, the last trade price of every period and a line with the trader's own earnings, endowment and final shares; a new trader reads "None. This is your first round." The block more than doubles the request. Reading (a) is therefore about being shown that block. It cannot tell its length from its content, and the earlier prices it shows were themselves off the value in the pilot.
3. *Who is new is not drawn afresh in every session.* For a seed the traders replaced are nested across compositions, so the mixed sessions of a seed share most of their new seats. Added to the analysis: the same difference between the two groups of seats in rounds 1 to 3, when no trader of the session is new, and the count of reading (a) net of it.
4. *The pilot motivated the test and is counted in it.* The count of (a) is reported with and without the pilot's session.
5. *Inside a session both groups see the same prices of the round*, so "no difference shown" in (a) is not evidence that experience does nothing. The sessions with no new trader and with only new traders give a comparison between sessions, which is outside reading (a) and is reported as a description.
6. *Reading (b) rarely fires.* Four means in order happen by chance one time in twelve, and the gap has to pass the largest of eighteen differences; "not shown" does not mean "does not move". The yardsticks compare means of two sessions.
7. The analysis script read the name of the model served from the wrong field. Corrected.

Analysis: `analysis/e2.py`, written and run on mock sessions before the first paid request.

## Plan E2: what the sessions show (added after the run, 4 December 2026)

Run on 4 December 2026 in the provider's off-peak hours: 16 of 16 sessions, 12,800 requests, none failed, none refused by the cap, one model name served throughout (`deepseek-flash`). Session files with the other session records under `e2_experience_composition/`. `python -s analysis/e2.py <dir of e2_experience_composition> <dir of e1_value_not_given_pilot> results <tex dir> [<tex dir of the Chinese version>]` prints everything below and writes `results/e2_*.csv` and the two tables of the paper.

**Reading (a): no difference shown, in both markets.** Share of round-4 answers at the value, traders who are shown earlier rounds against new ones, by session (new traders, seed): falling 82.1 against 78.3 (3, seed 1), 67.1 against 63.3 (3, seed 2), 46.0 against 70.0 (5, seed 1, the pilot), 61.7 against 74.3 (7, seed 1), 61.7 against 64.3 (7, seed 2); rising 25.7 against 28.3, 22.1 against 28.3, 28.0 against 36.0 (the pilot), 30.0 against 36.4, 25.0 against 34.3. The experienced are lower by ten points or more in 2 of 5 sessions in the falling market (1 of 4 without the pilot) and in 0 of 5 in the rising one, where they are lower in all five by 3 to 9 points. The same two groups of seats differ by up to 3.0 points (falling) and 8.0 points (rising) in rounds 1 to 3. Net of that difference the counts are the same. The pilot's gap of 24 points did not repeat.

**Reading (b): not shown, for every outcome, in both markets, as planned and with both yardsticks.** Round-4 means by number of new traders (0, 3, 7, 10): periods in which all ten agree, falling 20.0, 25.0, 10.0, 30.0 per cent (yardsticks 22.5 and 20.0), rising 17.5, 5.0, 7.5, 5.0 (15.0 and 15.0); trades, falling 2.5, 6.0, 7.0, 5.0 (5.0 and 4.0), rising 21.0, 25.5, 25.0, 26.0 (11.5 and 10.0); trade price less value in per cent of the mean value, falling -4.3, -3.2, -4.6, -4.8 (3.4 and 5.7), rising 39.5, 55.6, 76.3, 63.8 (60.3 and 38.8). In no case are the four means ordered.

**Description added after the run (not a reading of the plan).** The share of answers at the value depends on the round and the period of the request, with the same profile in the two seeds (independent draws) and in every composition: in the first period of a round 85 to 100 per cent; in the falling market periods 6 to 15 at 93 to 97 per cent in round 1 and 4 to 12 per cent in round 2; pooled by round 86.1, 31.8, 43.3 per cent and, in round 4, 63.7 for traders shown earlier rounds and 68.0 for new ones (rising 41.8, 24.1, 18.2, and 26.2 and 31.3). In the falling market every miss but a handful is the value of the next period; in the rising market that miss is 56 per cent of all answers and 16 per cent are far above the value. Why the round and the period matter has not been tested; a new trader's request in round 4 differs from one in round 1 in the round number and the record of the round so far. A split of round 4 by period (experienced below new in periods 6 to 10 in both markets and seeds) was made after the run and supports no claim.

**The market, 18 sessions with the value withheld.** All ten agree in 35 per cent of the periods (falling) and 9 per cent (rising) on average; 4.5 and 22 trades per round; mean trade price below the value in 31 of 36 rounds of the falling market and at it in 5 (mean -4.3 per cent of the mean value), above it in 36 of 36 rounds of the rising market (mean +74 per cent).

**Result check.** A reader who was given the session files and the definitions and not these conclusions recomputed, with code of its own, the per-session numbers of reading (a), the same-seat differences, the round-4 outcomes and their means by composition, both yardsticks, the shares by round and experience and by seed, round and block of periods, and applied the two readings: the same numbers and the same readings, and no departure of the data from the plan. Not covered by that check: the split of round 4 by period and experience, and the summary of the market over the 18 sessions.

**Cost.** Inside the cap agreed with the author.

## Page check P1: one session run from the served page (written on 4 December 2026, before the run)

**Question.** Does the page, served from its public address and opened in a browser with nothing intercepted, run a Plan IV session with the provider's model from the first request to the last, and is what it sends what the runner sends?

**Design.** One session of the cell `falling__free_dsflash` of grid `d12_free_deepseek`: falling market, value given, no average of others, laboratory wording, five new traders in round 4, seed 1, model deepseek-flash, sampling temperature as coded. Driver: `page_session_real.js` (headless Chrome, the page's own controls, the browser's ordinary rules in force). The driver was rehearsed first with a stand-in answering inside the browser.

**Done when** the 800 requests of the session are answered, the record is saved and the page's own Download button has written its file.

**Checks, fixed before the run.**
1. The system prompt and the ten requests of round 1, period 1 are, character for character, those of the runner's recorded session of the same cell and seed. Later requests depend on sampled answers and need not be equal.
2. The page's count of tokens equals the sum of the usage fields of the recorded answers, and no request went to an address other than the page's own site, the content network of the formula renderer and the provider.
3. The session's outcomes (share of answers at the value, periods in which all ten agree, orders, trades) are laid beside the runner's three sessions of the cell. A difference is reported as found.

**What it is not.** It is not a new observation for the paper's tables: the design and the seed are those of a session already there. It is reported as a check of the page.

**Cost.** A cap agreed with the author for this one session, typed into the page, which refuses any request that could pass it.

## Page check P1: what the session shows (added after the run, 4 December 2026)

Run on 4 December 2026 (15:24 UTC on the 3rd) from <https://ziganwang-create.github.io/virtual-experimentation/> in headless Chrome 158 with nothing intercepted: 800 requests sent, 800 answered by `deepseek-flash`, none failed, none refused by the page's cap, two minutes of wall time. The record (every request and answer) and the file written by the page's Download button are kept with the other session records under `page_sessions/`. `python -s analysis/page_check.py <record> <dir of d12_free_deepseek> falling__free_dsflash results/page_check_p1.csv` prints what follows.

1. The system prompt (2,086 characters) and the ten requests of round 1, period 1 are equal, character for character, to those of the runner's session of the same cell and seed. The same traders were asked in the same rounds and periods with the same experience (800 and 800).
2. The page's count of tokens equals the sum of the usage fields of the 800 recorded answers (prompt 773,143; answer 65,724). The browser asked three hosts: the page's own site, the content network of the formula renderer and the provider.
3. Outcomes beside the runner's three sessions of the cell (seeds 1 to 3):

| | Answers at the value (%) | Periods in which all ten agree (%) | Buy / sell / hold | Trades |
|---|---|---|---|---|
| Page, seed 1 | 99.5 | 96.2 | 115 / 463 / 222 | 15 |
| Runner, seed 1 | 99.6 | 96.2 | 166 / 476 / 158 | 20 |
| Runner, seed 2 | 99.9 | 98.8 | 104 / 522 / 174 | 16 |
| Runner, seed 3 | 99.7 | 98.8 | 94 / 494 / 212 | 6 |

Shares are means over the four rounds. The page's session is at the edge of the runner's three or just outside it: four of its 800 answers are off the value, against one to three in the runner's sessions (99.5 per cent at the value against 99.6 to 99.9); all ten agree in 96.2 per cent of the periods, the lowest of the runner's three (96.2 to 98.8); its 15 trades are inside their range (6 to 20). (A first version of this paragraph said "inside the range" for all three; that was wrong for the first and was corrected on 4 December 2026.) Its number of holds (222) is ten above the largest of the three (212) and its number of sells (463) is thirteen below the smallest (476); with one session this is reported and not interpreted.

What the check does not cover: a second browser; a session with the value withheld or with the average of others shown, run with the provider's model from the page (those settings were compared with the runner only with the stand-in model); a session stopped by the cap halfway.
