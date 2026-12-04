# Virtual experimentation: asset-market platform and replication code

Code and results for the paper "Which Assets Bubble More? A Virtual Experimentation Approach" (Zigan Wang), version 8, December 2026.

## What is here

| Folder | Content |
|---|---|
| `platform/` | The virtual trading platform used for the paper: a browser-based continuous double auction with six asset environments and three agent architectures (Plan I formula-defined, Plan II and Plan III LLM-driven), and since 3 December 2026 a fourth, Plan IV, in which language-model traders state a value and set the price of their own order. Open `platform/index.html` in a browser to run it. Third-party code with the additions listed below. |
| `replication/` | Headless runner that drives the same engine files from Node, so that every cell of the paper's tables can be repeated over many seeded sessions. Checked against the real page in headless Chrome, bit for bit (`replication/VALIDATION.md`). How the model works, with line references: `replication/MODEL_NOTES.md`. A second runner for sessions with language-model traders is described below. |
| `grids/` | The seven grid files that define every cell of version 8 for formula-defined traders: 488 cells, 200 seeded sessions each, 97,600 sessions. Some designs appear in more than one grid; counted once there are 412 designs and 82,400 sessions (`results/design_count.csv`). The files `l0_*`, `l1_*` and `l2_*` are the grids of the language-model sessions and their benchmarks. |
| `analysis/` | Python scripts that turn the raw runner output into the summaries in `results/` and the tables and figures of the paper. `analysis/build_all.sh` runs all of them. |
| `data/` | The single-session tables of version 7 of the paper, parsed into a CSV, for the comparison with the new runs. |
| `results/` | Derived results: one summary row per cell and round, session-level decompositions, and the numbers behind each table and figure (`results/README.md`). |

The raw output of the runs (one row per session and round, and one per session, round and period; about 1.5 GB) is not in this repository. It can be regenerated from the grid files and seeds; `results/README.md` says how.

## The page on the web

The page is served at <https://ziganwang-create.github.io/virtual-experimentation/>. It is the copy under `platform/` of this repository, with the four plans.

The served copy is the branch `gh-pages`, which holds the page, its style sheet, its icon and the scripts under `platform/js/`, and nothing else. `bash publish_page.sh` rebuilds that branch from the last commit of the current branch; `git push origin gh-pages` publishes it.

The page stores nothing and reports nothing: the page-view scripts of the original site are removed, and the three files of the formula renderer, which the browser takes from a content network, are pinned by their hashes in `index.html`. A key typed into a plan's panel is kept in memory only. Where it is sent is said in that panel: under Plan IV to the provider's own address or to one the user has typed; under Plans II and III the built-in addresses for three of the four providers are relays on another domain, as in the original code.

## Where the platform code comes from

`platform/` is a copy of the public repository <https://github.com/Mon-ius/assets> at commit `604ef12` (22 April 2026), with its full commit history. The code was written by Monius for this project. It is served at <https://assets.m0nius.com>. The copy was taken on 2 December 2026.

Neither repository carries a licence file yet. Until one is added, the code may be read and run to check the paper, and all other rights stay with its authors.

What has been changed under `platform/` since the copy was taken is listed in the two sections on changes below; the engine files that run the formula-defined traders are as copied. `platform/CNAME` and `platform/.github/` are inactive in this location and are kept only so that the copy matches the source.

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

## Sessions with language-model traders (Section 7 of the paper)

The plan of these sessions, written before the first production session, and what was run of it are in `replication/BRIEF_LLM.md`. In short:

| Arm | What it is | Sessions run |
|---|---|---|
| L1 | the platform's Plan II and Plan III as coded (prompts, parser and order rule of `platform/js/ai.js` and `platform/js/agents.js`), every decision the model's | 24 (2 per asset and plan; 10 were planned) |
| L0, L0m | the same menu with a chooser that uses no model: uniformly at random, or with the model's shares of bid, ask and hold | 1,200 and 2,400 (complete) |
| M1 | formula traders on three payoff-consistent markets (falling, flat, rising; `replication/free_markets.js`) | 600 (complete) |
| L2 | language-model traders who state a value and set their own prices on those three markets, three models | 17, 32 and 15 (60, 60 and 15 were planned) |
| L2p | L2 with a second wording of the prompt, smallest model | 18 (30 were planned) |

The paid runs were stopped on 2 December 2026, for cost, before the planned numbers were reached. Every session that finished is reported. The check of these results by an independent reader, which the plan called for, has not been done.

Files: `replication/run_session_llm.js` (one session; it wraps the same engine files, sends each trader's request to the provider and waits for the answers of a period before the next one starts), `replication/batch_llm.js` (a grid of sessions, with restart, an experiment identifier in every session file and a spending cap), `replication/batch_markets.js` (M1), `replication/test_llm_mock.js` (mechanics test with a mock model, no network), `analysis/tables_llm.py` (the two tables of Section 7 and the `results/llm_*.csv` files).

`replication/NO_PAID_RUNS` switches the paid runner off: while the file exists, `batch_llm.js` stops before it reads a key. Mock grids (`l0_*`) and `test_llm_mock.js` run without it. To repeat the paid sessions in your own copy, delete the file, supply your own key (`--key-file` or `OPENAI_API_KEY`) and set `--max-usd`; at the list prices of 2 December 2026 a session of 800 requests cost between 0.2 and 2.6 US dollars, depending on the model. A model's answers are not tied to the seed, so a rerun gives different sessions.

The session files (every prompt and answer, about 16 MB for the 106 sessions with a model and 420 MB for the benchmarks) are kept by the author with their SHA-256 checksums and are not in this repository.

## Changes to the platform files after the paper's sessions

Every session reported in version 8 of the paper was run on the files of commit `604ef12` as they were. On 3 December 2026 two changes were made to `platform/js/ai.js`, the file that serves the language-model traders:

- a provider entry for DeepSeek (`PROVIDERS.deepseek`: the provider's own address, the models `deepseek-flash` and `deepseek-v4-pro`, thinking mode switched off), reached through the existing OpenAI-format call. A request to the other providers is unchanged. The entry served the sessions of 3 December 2026 through the command-line runner. From the browser page it has been exercised with a stand-in model only (see Plan IV below); the provider answers a browser's cross-origin preflight for any origin, so a page opened from disk can reach it.
- a correction of the history block that Plan II and Plan III traders are shown. For the two assets whose reference value is redrawn every round (Random Walk, Jump/Crash), and for a session whose asset changes before the last round, the block labelled with an earlier round showed the reference-value path of the round in progress, future periods included. The path of each round is now stored when prompts are built and read back by round. The prompts of same-asset sessions with the four deterministic assets are unchanged.

Neither change touches the formula-defined traders: the smoke grid reruns byte for byte (`node batch.js grids/smoke.json --workers 1 --out <tmp>` in `replication/`, then compare with `results/smoke_rounds.csv` and `results/smoke_periods.csv`). `replication/test_llm_mock.js` covers both changes. The 24 Plan II and Plan III sessions of 2 December 2026 were run before the correction and are reported as such in the paper.

Also added on 3 December 2026, outside the platform files:

- `analysis/human_lag.py` and `analysis/accounting_lw.py` with `analysis/tables_accounting.py`: the two analyses of Section 8 of the paper. The first converts the falling, flat and rising regimes of Stöckl, Huber and Kirchler (2015) into currency and fits the self-weight of the belief recursion to one of them; it uses published numbers only. The second splits the mispricing of a pair of mirror markets into the part that changes sign with the direction of the value and the part that does not, from the sessions of `replication/batch_markets.js`, which now also runs the three payoff-consistent markets under other endowments (`--variants`).
- a plan for sessions with a second provider's model, `replication/BRIEF_DEEPSEEK.md`, with its grid (`grids/d12_free_deepseek.json`, written by `analysis/make_deepseek_grids.py`), a consensus treatment of the free-price arm and a provider option in `replication/run_session_llm.js`, and the analysis that goes with it (`analysis/tables_deepseek.py`). The eighteen sessions of this grid were run on 3 December 2026 (what happened is at the end of the brief); their results are in `results/deepseek_*.csv` and in Section 7 of the paper. A two-session pilot in which the numbers of the value are withheld (`grids/e1_value_not_given_pilot.json`, option `valueGiven: false` of the runner, `analysis/pilot_e1.py`) is described at the end of the brief. The analysis was written before the run and tested on sessions with a planted answer (`replication/make_mock_sessions.js`).
- sessions on experience with the value withheld (4 December 2026): grid `grids/e2_experience_composition.json` (written by `analysis/make_e2_grid.py`), plan, the check of the plan before the run and the result in `replication/BRIEF_DEEPSEEK.md` (Plan E2), analysis `analysis/e2.py`, which also writes Tables `tab_e2` and `tab_e2round` of the paper; all sixteen planned sessions were run;
- `analysis/heterogeneity_llm.py`, `analysis/disagreement_trade.py` and `analysis/tables_heterogeneity.py`: where traders of one model disagree, what goes with a far answer, and whether disagreement goes with trade (written after the sessions were known).
- a spending cap that is enforced before every request, with a ledger beside the driver (`replication/batch_llm.js`; see `replication/NO_PAID_RUNS`).

## Plan IV on the page

The sessions of Section 7 in which language-model traders set their own prices were run from the command line (`replication/run_session_llm.js`, arm `free`). Since 3 December 2026 the same experiment can be set up and watched on the page, as a fourth plan beside the platform's three.

What was added:

- `platform/js/freeplan.js` (new): the three payoff-consistent markets, the prompt, the parser, the order rule and the consensus line of the runner's free arm, a spending count with a cap, and a results panel. It is loaded after `main.js` and works by wrapping functions of the page; it passes every call through unchanged unless the plan is IV. No engine file is edited (`utility.js`, `messaging.js`, `assets.js`, `market.js`, `agents.js`, `logger.js`, `engine.js`, `ui.js`, `main.js` are as before), so the experiment identifiers of the runner and the output of the formula-defined traders are unchanged.
- `platform/index.html`: a Plan IV button, a settings panel (market, whether the fundamental value is given, whether the average of others' stated values is shown, wording, provider, key, model, sampling temperature, spending cap and prices), a results panel (Table 3 and a chart of stated values against the fundamental value) and a section in the Architecture tab.
- `platform/styles.css`: the rules for these.
- Removed from `platform/index.html`: the two page-view analytics scripts of the original site and the navbar link to their dashboard. A copy of the page opened elsewhere should not report its visits to the original site's account.

How it differs from Plans II and III as the page runs them: the engine waits for all answers of a period before the next tick; the price of an order is the trader's own; the asset of every round is the market chosen in the panel; and the call the engine schedules after the last tick of a session is not sent. Under Plan IV one press of Start runs one session, and the ten-session run of the Export button is switched off, because every session is paid for. The page counts what it spends at the prices typed into the panel, refuses to start a session the cap cannot cover, and sends no request that could pass the cap. The key is kept in memory only.

The check: `node replication/validate_planiv.js` opens the page from disk in headless Chrome, answers the model requests with a stand-in model (no request leaves the machine), runs the headless runner on the same seed, settings and stand-in, and compares the system prompt, every request, every answer, the consensus record and every trade for exact equality, for three sessions (falling with the value given; rising with the value withheld and the average shown; flat with the plain wording and the average shown; 2,400 requests). It also checks that a session is not started without a key or beyond the cap, and that Plan III and Plan I sessions still run after a visit to Plan IV. `node replication/validate_browser.js`, the earlier test of Plan I on the page against the runner, passes as before.

One session with a provider's model has been run from the served page (`replication/page_session_real.js`, 4 December 2026): 800 requests sent by the browser and answered, the first period's requests equal to those of the command-line session of the same design and seed, outcomes at the edge of the range of the three command-line sessions of that design (99.5 per cent of answers at the value against 99.6 to 99.9; 15 trades against 6 to 20; `replication/BRIEF_DEEPSEEK.md`, Page check P1; `results/page_check_p1.csv`). The other settings of the plan have been compared with the runner only with the stand-in model.

## What was not run

The remaining sessions of the language-model plan. Any human session. The single sessions with language-model traders of April 2026, reported in the paper as such, were not repeated on the engine of that date.
