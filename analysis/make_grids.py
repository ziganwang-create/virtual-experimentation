"""Write the production grids of the version-8 plan as JSON files for replication/batch.js.

Every grid uses seeds 1..200 (fixed in BRIEF.md before any run). Cells in one grid share the
seed list, so contrasts between cells are paired by seed.

Usage: python make_grids.py <out_dir> [seed_from seed_to]
"""
import json
import sys
from pathlib import Path

ASSETS = ["linearDeclining", "constantPerpetual", "linearGrowth", "cyclicalSine", "randomWalk", "jumpCrash"]
SHORT = {"linearDeclining": "LD", "constantPerpetual": "CP", "linearGrowth": "LG",
         "cyclicalSine": "CY", "randomWalk": "RW", "jumpCrash": "JC"}

BASE = dict(N=10, R=4, r=4, srr=0.5, alpha0=1.0, sigma0=5, omega0=0.6,
            gammaAlpha=0.15, gammaSigma=0.3, applyBias=False, applyNoise=True)

# The eleven parameter rows of Table 1 in version 7, in the paper's order.
TABLE1_ROWS = [
    ("base", {}),
    ("N100", {"N": 100}),
    ("R6r6", {"R": 6, "r": 6}),
    ("R8r7", {"R": 8, "r": 7}),
    ("srr40", {"srr": 0.4}),
    ("srr30", {"srr": 0.3}),
    ("srr20", {"srr": 0.2}),
    ("alpha09", {"alpha0": 0.9}),
    ("alpha08", {"alpha0": 0.8}),
    ("omega09", {"omega0": 0.9}),
    ("sigma10", {"sigma0": 10}),
]


def cell(name, pre, post, **over):
    cfg = dict(BASE)
    cfg.update(preAsset=pre, postAsset=post)
    cfg.update(over)
    return {"name": name, "config": cfg}


def grid_g1():
    cells = []
    for a in ASSETS:
        for row, over in TABLE1_ROWS:
            cells.append(cell(f"{SHORT[a]}-{SHORT[a]}__{row}", a, a, **over))
    return cells


def grid_g2():
    return [cell(f"{SHORT[p]}-{SHORT[q]}__base", p, q) for q in ASSETS for p in ASSETS]


def grid_g3():
    cells = []
    for a in ASSETS:
        for k in range(0, 11):
            cells.append(cell(f"{SHORT[a]}-{SHORT[a]}__srr{k * 10:03d}", a, a, srr=k / 10))
    return cells


def grid_g4a():
    cells = []
    for q in ASSETS:
        for p in ASSETS:
            if p == q:
                continue
            for w in (0.0, 0.25, 0.5, 0.75, 1.0):
                cells.append(cell(f"{SHORT[p]}-{SHORT[q]}__tw{int(w * 100):03d}", p, q, transferWeight=w))
    return cells


def grid_g4a_own():
    """Same-asset sessions with the transfer weight set by hand (the diagonal that grid_g4a leaves out).

    The plan of 2 December 2026 listed the weight intervention for every training/test pair, 180 cells.
    The first production run covered the 150 pairs of different assets. A reviewer of the results
    pointed out the gap, and these 30 cells were run afterwards with the same seeds (grid G4b)."""
    cells = []
    for a in ASSETS:
        for w in (0.0, 0.25, 0.5, 0.75, 1.0):
            cells.append(cell(f"{SHORT[a]}-{SHORT[a]}__tw{int(w * 100):03d}", a, a, transferWeight=w))
    return cells


def grid_g4bcde():
    cells = []
    for a in ASSETS:
        s = SHORT[a]
        # (b) crossed schedules
        for om in ("asCoded", "off"):
            for sg in ("asCoded", "off"):
                cells.append(cell(f"{s}-{s}__omega_{om}__sigma_{sg}", a, a, omegaSchedule=om, sigmaSchedule=sg))
        # (c) omega dose-response, all agents, all rounds
        for w in (0.5, 0.6, 0.7, 0.8, 0.9, 1.0):
            cells.append(cell(f"{s}-{s}__omegaFixed{int(w * 100):03d}", a, a, omegaFixed=w))
        # (d) peer messages off
        cells.append(cell(f"{s}-{s}__nocomm", a, a, communication=False))
        # (e) valuation noise off
        cells.append(cell(f"{s}-{s}__nonoise", a, a, applyNoise=False))
        # (g) reservation enforced
        cells.append(cell(f"{s}-{s}__reserve", a, a, enforceReservation=True))
    # (f) model value follows the reference FV in the two stochastic assets
    for a in ("randomWalk", "jumpCrash"):
        s = SHORT[a]
        cells.append(cell(f"{s}-{s}__fvObserved", a, a, fvObserved=True))
    return cells


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    s0 = int(sys.argv[2]) if len(sys.argv) > 2 else 1
    s1 = int(sys.argv[3]) if len(sys.argv) > 3 else 200
    grids = {
        "g1_table1": grid_g1(),
        "g2_table4": grid_g2(),
        "g3_composition": grid_g3(),
        "g4a_transfer_weight": grid_g4a(),
        "g4b_transfer_weight_own": grid_g4a_own(),
        "g4_channels": grid_g4bcde(),
    }
    for name, cells in grids.items():
        names = [c["name"] for c in cells]
        assert len(names) == len(set(names)), f"duplicate cell names in {name}"
        (out / f"{name}.json").write_text(
            json.dumps({"name": name, "seeds": {"from": s0, "to": s1}, "base": {}, "cells": cells}, indent=1), encoding="utf-8")
        print(f"{name}: {len(cells)} cells x {s1 - s0 + 1} seeds = {len(cells) * (s1 - s0 + 1)} sessions")


if __name__ == "__main__":
    main()
