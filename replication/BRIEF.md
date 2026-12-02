# Research brief: version 8 of "Which Assets Bubble More?"

Written 2 December 2026, before the first replication run. Kept short on purpose.

## What was asked

Zigan Wang (1 December 2026): find the code of the website the paper depends on; if it cannot be found, rebuild it; improve the paper and write it at the highest level.

The code was found (github.com/Mon-ius/assets, commit 604ef12, 22 April 2026) and is copied to `platform/`. No rebuild is needed. What remains is the paper.

## Question and target

1. In the market as coded, what is the distribution of round-level mispricing by asset, by round (experience) and by treatment (N, R and r, session replacement rate, alpha0, omega0, sigma0), over many independently seeded sessions? Version 7 reports one session per cell.
2. Which mechanism produces the sign and the size of mispricing in each asset? An analytic prediction is compared with the simulation.
3. For each headline claim of version 7, is the pattern imposed by an assumption of the model or does it come out of trading? The three places where this matters are the experience rule (alpha, sigma, omega as fixed functions of rounds played), the cross-asset transfer rule (trained parameters are scaled back toward novice values by the absolute correlation of the two fundamental-value paths) and the information structure of the Random Walk and Jump/Crash assets (agents price a model value that does not follow the realised fundamental value).
4. Do the predictions agree in sign with published human experiments that vary the fundamental-value process?

## The outcome variable

The original one is kept: the signed mispricing the platform displays, the mean over a round's price-history entries of (P - FV)/FV (`platform/js/ui.js`, `_mispricingByRound`). Version 7 writes the denominator as P; the code has used FV since the measure was added on 19 April 2026. Reported beside it, as additions: relative deviation RD and relative absolute deviation RAD of Stoeckl, Huber and Kirchler (2010), and the mean of (P - FV)/P.

## Sample and procedure

Plan I (formula-defined agents) only for new runs. Each cell of Tables 1 and 4 of version 7 is rerun with the unmodified engine files over S seeded sessions (S fixed before looking at results: 200 for every cell; seeds 1 to 200). Baseline: N = 10, R = 4, r = 4, replacement rate 50%, alpha0 = 1, sigma0 = 5, omega0 = 0.6, gamma_alpha = 0.15, gamma_sigma = 0.3, prior bias off, prior noise on, betas (0.5, 0.2, 0.2, 0.1). Inference: session is the unit; means with 95% confidence intervals; differences between cells by two-sample tests on session-level values.

## Done means

- A headless runner that reproduces the website's Plan I numbers for the same seed (checked against the real page in a headless browser).
- Tables 1 and 4 with mean, standard deviation, confidence interval and number of sessions per cell.
- The analytic prediction beside the simulated value for every deterministic asset.
- Switch-off runs that attribute each pattern to a channel.
- A compiled paper in which every number comes from a results file.
- Plan check and result check by a fresh-context reviewer and by a model from another vendor.

## What would not answer the question

Numbers from a re-implementation that has not been matched to the original engine. Single-seed numbers presented as findings. Any claim about the LLM plans that rests on new runs, because none will be made here (they need his API key and his money).

## May not be changed without saying so

The engine files. The definition of the original outcome. The list of six assets. The parameter values of each cell. The seeds and the number of sessions after results are seen.

## Departures from version 7, each labelled in the paper and in the report to him

- D1. The mispricing formula in the text is corrected to match the code (denominator FV).
- D2. RD and RAD are added beside the original measure.
- D3. Table 3 is described as what was run in April 2026 (prompt-only LLM agents). Version 7 relabelled it "human-skill-distilled" while the numbers stayed identical to version 6. The distillation is described as planned work.
- D4. Cross-asset transfer is presented as an assumed rule with its implications, plus two counterfactual rules (full transfer, no transfer).
- D5. For Random Walk and Jump/Crash a variant in which agents observe the current fundamental value is run beside the original.
- D6. The literature section faces the human experiments that already vary the fundamental-value process.
- D7. Section 5 compares the virtual results with published human experiments and keeps the design of the new human sessions as planned work.
- D8. Tables 2 and 3 (LLM plans) are kept as single-session results from April 2026 and labelled as such.

## Known failure modes and the check for each

| Failure | Check |
|---|---|
| The runner does not reproduce the site | Same seed, same per-round mispricing as the page in a headless browser, for several seeds and two assets |
| The analytic formula is wrong | Compare with the simulation with noise off, period by period |
| A pattern is produced by the metric | Report the original measure, RD and RAD side by side |
| A citation is misremembered | Every reference checked against the PDF in the folder or a publisher page seen in this work; otherwise marked to verify |
| A claim outruns the evidence | Imposed features are called assumptions; single runs are called single runs |

## Blocked routes

New LLM runs (no authorisation to spend on the API). New human sessions. Both are stated as not done.
