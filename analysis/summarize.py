"""Cell-by-round summary statistics from a <grid>_rounds.csv written by replication/batch.js.

Unit of observation: one session (one seed). For every cell, round and measure the script
reports n, mean, sd, standard error, a 95% normal interval, median, quartiles, the share of
sessions with a positive value, and a percentile-bootstrap 95% interval for the mean
(2,000 resamples of sessions, seed fixed) which matters for the heavy-tailed stochastic assets.

All ratio measures are converted to per cent.

Usage: python summarize.py <rounds_csv> <out_summary_csv>
"""
import sys

import numpy as np
import pandas as pd

PCT = ["signedPct", "absPct", "signedPctOverP", "tradeSignedPct", "RD", "RAD"]
OTHER = ["nTrades", "volume", "staleShare", "negInvAgentTicks", "negCashAgentTicks",
         "nPeriodsNoTrade", "nUnpriced", "shareNovice", "transferWeightApplied",
         "novOmega", "vetOmega", "novSigma", "vetSigma", "novAlpha", "vetAlpha", "agentTicks",
         "reservationRejects"]
BOOT = 2000


def boot_ci(x, rng):
    x = np.asarray(x, dtype=float)
    if len(x) < 2:
        return (np.nan, np.nan)
    idx = rng.integers(0, len(x), size=(BOOT, len(x)))
    m = x[idx].mean(axis=1)
    return tuple(np.percentile(m, [2.5, 97.5]))


def main():
    src, out = sys.argv[1], sys.argv[2]
    d = pd.read_csv(src)
    for c in PCT:
        if c in d.columns:
            d[c] = 100.0 * d[c]
    rng = np.random.default_rng(20261202)
    rows = []
    for (cell, rnd), g in d.groupby(["cell", "round"], sort=False):
        base = {"cell": cell, "round": int(rnd), "asset": g["asset"].iloc[0],
                "isPostReplacement": int(g["isPostReplacement"].iloc[0]) if "isPostReplacement" in g else "",
                "sessions": int(len(g))}
        for c in PCT:
            if c not in g.columns:
                continue
            x = g[c].dropna().to_numpy(dtype=float)
            n = len(x)
            if n == 0:
                continue
            mean = x.mean()
            sd = x.std(ddof=1) if n > 1 else np.nan
            se = sd / np.sqrt(n) if n > 1 else np.nan
            lo, hi = boot_ci(x, rng)
            base.update({
                f"{c}_n": n, f"{c}_mean": mean, f"{c}_sd": sd, f"{c}_se": se,
                f"{c}_lo": mean - 1.96 * se if n > 1 else np.nan,
                f"{c}_hi": mean + 1.96 * se if n > 1 else np.nan,
                f"{c}_median": np.median(x), f"{c}_q25": np.percentile(x, 25), f"{c}_q75": np.percentile(x, 75),
                f"{c}_sharePos": float((x > 0).mean()), f"{c}_bootLo": lo, f"{c}_bootHi": hi,
            })
        for c in OTHER:
            if c in g.columns:
                v = pd.to_numeric(g[c], errors="coerce")
                base[f"{c}_mean"] = v.mean()
        rows.append(base)
    s = pd.DataFrame(rows)
    s.to_csv(out, index=False, float_format="%.6g")
    print(f"{src}: {len(d)} session-rounds, {d['cell'].nunique()} cells, seeds {d['seed'].min()}-{d['seed'].max()} "
          f"-> {out} ({len(s)} rows)")


if __name__ == "__main__":
    main()
