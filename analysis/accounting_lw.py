"""Two-part accounting of mispricing in a pair of mirror markets.

With a falling and a rising market that mirror each other, write the relative deviation of each as
    RD_fall = L + W        RD_rise = -L + W
so that  L = (RD_fall - RD_rise) / 2  (the part that changes sign with the direction of the value)
and      W = (RD_fall + RD_rise) / 2  (the part that does not).
The flat market, where nothing moves, gives a third number, RD_flat.

Model side: the three payoff-consistent markets run with formula traders (replication/batch_markets.js,
200 seeded sessions each). The same seed gives the same endowments in the three markets, so L, W and
W - RD_flat are computed seed by seed and reported with paired 95 per cent intervals.

Human side: published pairs, typed in from the sources named in paper_v8/notes (lit_check_partB.md and
lit_check_partE_designs.md); the arithmetic only.

Usage: python -s analysis/accounting_lw.py <m1_markets_rounds.csv> [<m2_markets_rounds.csv> ...] <out_csv>
"""
import sys

import numpy as np
import pandas as pd


def ci(x):
    x = np.asarray(x, float)
    x = x[np.isfinite(x)]
    n = len(x)
    m = x.mean()
    se = x.std(ddof=1) / np.sqrt(n)
    t = 1.972 if n >= 200 else float(pd.Series([12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228])[min(n, 11) - 2])
    return m, m - t * se, m + t * se, n


def model_side(paths):
    frames = []
    for path in paths:
        d = pd.read_csv(path)
        if "variant" not in d.columns:
            d["variant"] = "base"
        frames.append(d)
    d = pd.concat(frames, ignore_index=True)
    d["mk"] = d["market"].astype(str)
    d["RDp"] = 100 * d["RD"]
    w = d.pivot_table(index=["variant", "seed", "round"], columns="mk", values="RDp").reset_index()
    rows = []
    for (variant, rnd), g in w.groupby(["variant", "round"]):
        L = (g["falling"] - g["rising"]) / 2
        W = (g["falling"] + g["rising"]) / 2
        for name, x in (("RD falling", g["falling"]), ("RD flat", g["flat"]), ("RD rising", g["rising"]),
                        ("L = (fall - rise)/2", L), ("W = (fall + rise)/2", W), ("W - RD flat", W - g["flat"])):
            m, lo, hi, n = ci(x)
            rows.append(dict(side="model", source="formula traders, three payoff-consistent markets", variant=variant, round=int(rnd),
                             quantity=name, mean=m, lo=lo, hi=hi, n=n))
    return pd.DataFrame(rows)


# Published pairs: (source, RD falling, RD flat or None, RD rising), per cent. See the notes for table and page.
HUMAN = [
    ("Stoeckl, Huber and Kirchler (2015), regimes 1-3", 39.9, 1.3, -15.2),
    ("Giusti, Jiang and Xu (2014 working paper), treatments F and R", 72.3, None, -0.3),
    ("Marquardt, Noussair and Weber (2019), Bear and Bull", 1.20, None, -3.69),
]


def human_side():
    rows = []
    for src, f, flat, r in HUMAN:
        rows.append(dict(side="human", source=src, round=None, quantity="RD falling", mean=f))
        if flat is not None:
            rows.append(dict(side="human", source=src, round=None, quantity="RD flat", mean=flat))
        rows.append(dict(side="human", source=src, round=None, quantity="RD rising", mean=r))
        rows.append(dict(side="human", source=src, round=None, quantity="L = (fall - rise)/2", mean=(f - r) / 2))
        rows.append(dict(side="human", source=src, round=None, quantity="W = (fall + rise)/2", mean=(f + r) / 2))
        if flat is not None:
            rows.append(dict(side="human", source=src, round=None, quantity="W - RD flat", mean=(f + r) / 2 - flat))
    return pd.DataFrame(rows)


def main():
    args = sys.argv[1:]
    out_csv = args[-1]
    m = model_side(args[:-1])
    h = human_side()
    out = pd.concat([m, h], ignore_index=True)
    out.to_csv(out_csv, index=False, float_format="%.4f")
    pd.set_option("display.width", 220)
    for variant, g in m.groupby("variant"):
        print("==", variant)
        print(g.pivot_table(index="quantity", columns="round", values="mean").round(2).to_string())
    k = m[m.quantity.isin(["W = (fall + rise)/2", "W - RD flat"])]
    print(k.round(2).to_string(index=False))
    print(h.round(2).to_string(index=False))


if __name__ == "__main__":
    main()
