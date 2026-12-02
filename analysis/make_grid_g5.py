"""Grid G5: sensitivity, the disagreement test, the supply test and the DLM-design comparison.

Added on 2 December 2026 after two plan reviews asked for (a) sensitivity to settings that the paper
holds fixed, (b) a test that separates disagreement from the level of the self-weight, (c) a test of
the role of the supply of shares, and (d) a comparison at the design of Dufwenberg, Lindqvist and
Moore (2005). Seeds 1..200 as for every other grid.

Usage: python make_grid_g5.py <out_json>
"""
import json
import sys

ASSETS = {"LD": "linearDeclining", "CP": "constantPerpetual", "LG": "linearGrowth", "CY": "cyclicalSine"}
BASE = dict(N=10, R=4, r=4, srr=0.5, alpha0=1.0, sigma0=5, omega0=0.6, gammaAlpha=0.15, gammaSigma=0.3,
            applyBias=False, applyNoise=True)


def cell(name, **over):
    cfg = dict(BASE)
    cfg.update(over)
    return {"name": name, "config": cfg}


def main():
    cells = []
    for s, a in ASSETS.items():
        k = dict(preAsset=a, postAsset=a)
        # (a) sensitivity
        cells.append(cell(f"{s}-{s}__riskNeutral", riskMix={"loving": 0, "neutral": 100, "averse": 0}, **k))
        cells.append(cell(f"{s}-{s}__ticks09", ticksPerPeriod=9, **k))
        cells.append(cell(f"{s}-{s}__ticks36", ticksPerPeriod=36, **k))
        cells.append(cell(f"{s}-{s}__N6", N=6, **k))
        # (b) disagreement: same noise for everybody; mixed self-weights (0.6 and 0.9 in round 4)
        #     against a common self-weight of 0.75 in every round
        cells.append(cell(f"{s}-{s}__mixed_sigoff", sigmaSchedule="off", **k))
        cells.append(cell(f"{s}-{s}__homog075_sigoff", sigmaSchedule="off", omegaFixed=0.75, **k))
        # (c) supply of shares: every trader starts with 10 or with 30 shares instead of 2 to 4
        cells.append(cell(f"{s}-{s}__inv10", invMin=10, invMax=10, **k))
        cells.append(cell(f"{s}-{s}__inv30", invMin=30, invMax=30, **k))
        #     and buying power: cash of 100 to 300 cents instead of 800 to 1,200 (one to three shares' worth)
        cells.append(cell(f"{s}-{s}__cashlow", cashMin=100, cashMax=300, **k))
        #     composition with scarce cash: 20% and 80% experienced traders in the test round
        cells.append(cell(f"{s}-{s}__cashlow_srr80", cashMin=100, cashMax=300, srr=0.8, **k))
        cells.append(cell(f"{s}-{s}__cashlow_srr20", cashMin=100, cashMax=300, srr=0.2, **k))
    # (d) the DLM design as far as the platform allows: 10 periods, 6 traders, two or four of them new in round 4
    for w0 in (0.6, 0.3, 0.2, 0.1):
        for srr, lab in ((1 / 3, "srr33"), (2 / 3, "srr67")):
            cells.append(cell(f"DLM_T10_N6_{lab}_omega{int(round(w0 * 100)):03d}", preAsset="linearDeclining",
                              postAsset="linearDeclining", T=10, N=6, srr=srr, omega0=w0))
            # the same with endowments in the range of the original experiment, on the platform's scale
            # (the reference value starts at 50 here against 100 in the experiment, so 200-600 cents
            # become 100-300 and the two or six shares stay)
            cells.append(cell(f"DLMe_T10_N6_{lab}_omega{int(round(w0 * 100)):03d}", preAsset="linearDeclining",
                              postAsset="linearDeclining", T=10, N=6, srr=srr, omega0=w0,
                              cashMin=100, cashMax=300, invMin=2, invMax=6))
    names = [c["name"] for c in cells]
    assert len(names) == len(set(names))
    json.dump({"name": "g5_sensitivity", "seeds": {"from": 1, "to": 200}, "base": {}, "cells": cells},
              open(sys.argv[1], "w", encoding="utf-8"), indent=1)
    print(f"g5_sensitivity: {len(cells)} cells x 200 seeds = {len(cells) * 200} sessions")


if __name__ == "__main__":
    main()
