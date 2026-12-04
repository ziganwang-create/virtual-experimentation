# Validation of the headless runner against the real page

Date: 2 December 2026. Level reached: **primary (exact match with the real site in a headless browser)**.
The displayed per-round mispricing (`signedPct`, `absPct`, and `absMean`) is bit-identical between the page
and `runSession` in all 22 compared sessions, and so are the full price history (every tick), the full
trade list, the replaced agent ids and every agent's final cash and inventory. In 5 of the 22 sessions one
or two dividend values differ in the last bit (largest relative difference 7.8e−16); the cause is the
browser's floating-point library, explained below.

## How it was run

```
cd D:\project\virtual-experimentation\lab\replication
npm install --save-dev puppeteer-core        # PUPPETEER_SKIP_DOWNLOAD=1; no browser downloaded
node validate_browser.js --browser chrome    # writes validation/browser_validation.json
node validation/libm_check.js                # writes nothing; output saved to validation/libm_check_output.txt
```
Console output of the comparison: `validation/browser_validation_console.txt`.
Full record (settings, page defaults at load, blocked requests, every round, first difference of every
compared array): `validation/browser_validation.json`.

Browser: Google Chrome 158.0.8127.37, headless, launched by puppeteer-core 25.19.0 from
`C:\Program Files\Google\Chrome\Application\chrome.exe`. Edge was tried first: `msedge.exe` 158 exits with
code 0 at launch on this machine (two version folders, 158.0.4370.33 and .45, are installed; probably a
pending update hand-off), so Chrome was used. Node v22.22.3 for the runner.

What the script does (`validate_browser.js`):
1. Opens `platform/index.html` from disk. Every request that is not `file:`, `data:`, `blob:` or `about:`
   is aborted. Blocked in each page load: the three KaTeX files on cdn.jsdelivr.net and
   `https://cloud.umami.is/script.js` (4 requests). No page errors.
2. Reads the page's defaults at load and compares them with the runner's ported defaults: `config`,
   `TOTAL_N`, `tunables`, `riskMix`, `extendedConfig`, `plan`, `replacementRound`, `sessionRates`,
   `ExperienceConfig`, `HEURISTIC_BETAS` all equal (`defaultChecks` in the JSON).
3. Sets the batch on the page's own `App` object (N through `App.setTotalN`, R, r, tunables, per-session
   rates and asset pairs), sets tick pacing to maximum (`tickInterval = 0`, all ticks in one frame), and
   forces the seeds by replacing `App._rollSeed` (main.js:1962), the only place the page draws a seed.
   Then calls `App.start()`, the same path as a click on Start, and `App.start()` again at each auto-pause.
4. After each session, reads `UI._mispricingByRound(Replay.buildLiveView(App.market, App.logger,
   App.agents, App.ctx), App.config)`, i.e. the page's own function on the page's own view, plus the full
   price history, trades, dividends, replacement event and agent states.
5. Runs `runSession` with the same seed, the same session index (batch position 1..10) and the same
   settings, and compares.

## Batch A: the acceptance test of the brief (baseline, N = 10, R = 4, r = 4, rate 50%, Prior Bias off)

Signed mispricing ×100 as shown by the page; the runner's value is identical in every case
(`exactAllRounds = true`).

| Session | Seed | Pre → post | R1 | R2 | R3 | R4 | Trades | Path identical | Dividends differing |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 1 | LD → LD | 15.0406 | 9.8785 | 5.1743 | 8.8184 | 5739 | yes | 0/80 |
| 2 | 2 | LD → LD | 13.4167 | 7.9746 | 4.7432 | 8.6733 | 5848 | yes | 0/80 |
| 3 | 3 | LD → LD | 11.1841 | 8.9730 | 5.9082 | 8.9270 | 5801 | yes | 0/80 |
| 4 | 1 | CY → CY | 3.1339 | 1.7600 | 1.1983 | 3.5868 | 5126 | yes | 1/80 |
| 5 | 2 | CY → CY | 3.1879 | 2.0124 | 1.0045 | 3.6537 | 5198 | yes | 2/80 |
| 6 | 3 | CY → CY | 2.9870 | 1.7208 | 1.0212 | 3.6895 | 5266 | yes | 1/80 |
| 7 | 1 | JC → JC | 10.0751 | 26.2214 | −7.2410 | 19.5979 | 5735 | yes | 0/80 |
| 8 | 2 | JC → JC | 112.2149 | −26.8056 | 26.1182 | −24.1047 | 5759 | yes | 0/80 |
| 9 | 3 | JC → JC | −25.7502 | −25.5569 | 21.3552 | 18.2189 | 5790 | yes | 0/80 |
| 10 | 4 | LG → LD | −3.0096 | −2.1029 | −1.0012 | 9.0955 | 5398 | yes | 1/80 |

Session 10 is the cross-asset session with replacement: 5 of 10 agents replaced at the end of round 3,
asset swapped from Linear Growth to Linear Declining, transfer weight |corr| = 1 on both sides.

## Batches B and C: extra coverage (not required by the brief)

- **B** (N = 20, R = 6, r = 5, rate 30% → 6 replaced, α0 = 0.8 so the heuristic H is active, σ0 = 10,
  ω0 = 0.9 so ω exceeds 1 for veterans, Prior Bias at the site default ON): CP→CP, LG→LG, RW→RW, LD→CY,
  CY→JC, JC→RW, RW→LD, CP→LG, LG→CP, LD→LD with seeds 1001-1009 and 2309471234 (a seed above 2^31, to
  test the signed-int path in `engine.js:261`). Transfer weights on the page and in the runner: 1, 1, 1,
  0.3774097702254776, 0.37740977022547756, 0, 0, 0, 0, 1 (equal digit for digit). All 6 rounds of all 10
  sessions bit-identical; price paths identical; one session (LG→LG) has 1 of 120 dividends differing in
  the last bit.
- **C** (N = 100, baseline, 50 replaced): LD→LD seed 5 (R1..R4 = 12.8115, 8.1625, 5.0681, 7.4495) and
  RW→RW seed 6 (−8.4402, −5.6571, −22.2103, 24.6457). Everything bit-identical, dividends included.

## Summary (from `summary` in `validation/browser_validation.json`)

| Count | Value |
|---|---|
| sessions compared | 22 |
| per-round mispricing (signedPct, absPct, absMean) bit-identical | 22 |
| price history, trades, replaced ids, final cash and inventory bit-identical | 22 |
| everything bit-identical, dividends included | 17 |
| sessions with last-bit dividend differences | 5 (4 Cyclical or Linear Growth sessions of batch A, 1 of B) |
| largest relative difference in any dividend | 7.79e−16 |
| at least 6 significant digits on every round | yes |

## Why some dividends differ in the last bit

The dividends of Linear Growth and Cyclical are `max(0, mean + sqrt(−2 log u)·cos(2πv))` (`assets.js:47-53`).
`validation/libm_check.js` evaluates the same functions on 200 000 arguments in Node and in the same
Chrome: `Math.sin` agrees everywhere, but `Math.cos` differs on 6 627 arguments, `Math.log` on 14 598,
`Math.sqrt(−2·log u)` on 7 369 (inherited from log) and `Math.exp` on 36 364, always by one unit in the
last place (largest relative difference 2.2e−16; `validation/libm_check_output.txt`). The two V8 versions
ship different elementary-function code. The summation order of the measure is not the cause: the
measure is computed by the same function over the same entries in the same order and matches exactly.

The same last-bit differences also reach the agents' noise draws (Box–Muller, `utility.js:227-235`) and
the σ schedule (`Math.exp`), but in these 22 sessions they never moved a cent-rounded price or flipped an
expected-utility comparison, so prices and trades stayed identical. This cannot be guaranteed: a rare
last-bit difference could flip a decision, after which the paths diverge. The website's own number for a
seed therefore depends on the visitor's browser version in the same way.

## Further checks of the runner itself

- Instrumented runner versus the engine run without the lean speed-ups (`lean: false`, full logger and
  replay snapshots) and versus a fresh vm context: identical price history, trades, round rows and period
  rows for all six assets under two configurations (seed 11; command in PROGRESS.md, run 2 Dec 2026).
- `batch.js` with 1 worker and with 8 workers on the smoke grid: byte-identical CSV files
  (`cmp`, sha256 of `results/smoke_rounds.csv` = 97ef8c76…12ba9).
- Inside the vm `Math.random` throws; no session has called it.

## Plan IV on the page (added 3 December 2026)

`node validate_planiv.js` tests the fourth plan of the page (`platform/js/freeplan.js`) against the free
arm of `run_session_llm.js`, the runner of the paper's language-model sessions. The page is opened from
disk in headless Chrome; requests to the model address are answered inside the test by a stand-in model
whose answer depends only on the text of the request, and the runner is given the same stand-in. No
request leaves the machine.

| Session | Market | Value | Average of others | Wording | New traders in round 4 | Requests | Trades | Result |
|---|---|---|---|---|---|---|---|---|
| seed 1 | falling | given | not shown | laboratory | 5 | 800 | 148 | identical |
| seed 2 | rising | withheld | shown | laboratory | 3 | 800 | 143 | identical |
| seed 3 | flat | given | shown | plain | 7 | 800 | 158 | identical |

"Identical" means equal on both sides: the system prompt; every request (round, period, trader,
experience, full text); every answer and what was read from it; the record of the consensus line; every
trade (tick, round, period, price, buyer, seller). The stand-in leaves out the action in about one answer
in twenty and writes some labels in bold, so the no-decision path and the parser's tolerance are used
(36 to 50 answers without a decision per session).

Also checked: the first visit to the plan selects the provider whose built-in address is its own; a
session is not started without a key, when the key would go to a built-in relay address, or when the
spending cap cannot cover it, and no request is sent in those cases; the ten-session run of the Export
button is refused; after a visit to Plan IV, a Plan III session (810 model calls answered by the stand-in)
and a Plan I session run to their end with nothing of Plan IV attached; the only outside addresses the
page asks for are the three files of the formula renderer. `validate_browser.js` was run again after the
change: the same 22 sessions, the same summary, the same engine code hash as before.

One session with a provider's model was then run from the served page (4 December 2026; plan and result
in `BRIEF_DEEPSEEK.md`, Page check P1): the browser sent 800 requests to the provider with nothing
intercepted and all were answered; the system prompt and the ten requests of the first period equal
those of the runner's session of the same cell and seed; the page's token count equals the sum over
the recorded answers; four of the session's 800 answers are off the value against one to three in the
runner's three sessions of the cell (99.5 per cent at the value against 99.6 to 99.9), all ten traders
agree in 96.2 per cent of the periods against 96.2 to 98.8, and there are 15 trades against 6 to 20
(`analysis/page_check.py`, `results/page_check_p1.csv`).

Not covered: with a provider's model, the settings other than the baseline of the falling market (value
withheld, average of others, plain wording, the other two markets); browsers other than Chrome; a session
stopped by the cap halfway (the stop is coded and was not provoked in the test).

## Not done

- No fallback statistical comparison with the paper's single-session values was needed or run.
- Edge could not be driven (see above); Chrome only.
- No reviewer outside this session has read the runner code yet.
