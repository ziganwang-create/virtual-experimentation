"""Write the grid of the planned experience sessions (replication/BRIEF_DEEPSEEK.md, "Plan E2").

  e2_experience_composition   eight cells: the free-price arm with the numbers of the fundamental
                              value withheld (as in pilot E1), falling and rising market, and 0, 3, 7
                              or 10 of the ten traders of round 4 new (the platform's `srr`); the
                              others have played rounds 1 to 3 and are shown them

Two seeds per cell, 16 sessions. The two pilot sessions (five new traders, seed 1) are the middle point
of the same design. Everything else is as in the baseline arm of d12_free_deepseek.

Usage: python make_e2_grid.py <out_dir>
"""
import json
import sys
from pathlib import Path

MARKETS = ["falling", "rising"]
NEW_IN_ROUND_4 = [0, 3, 7, 10]
LLM = {"model": "deepseek-flash", "provider": "deepseek"}
N_SEEDS = 2


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    cells = []
    for m in MARKETS:
        for k in NEW_IN_ROUND_4:
            cells.append(dict(name=f"{m}__novalue_new{k:02d}_dsflash",
                              config={"preAsset": "linearDeclining", "srr": k / 10},
                              llm={"plan": "III", "arm": "free", "market": m, "promptVariant": "lab",
                                   "valueGiven": False}))
    g = dict(name="e2_experience_composition", seeds={"from": 1, "to": N_SEEDS}, llm=LLM, cells=cells)
    with open(out / "e2_experience_composition.json", "w", encoding="utf-8", newline="\n") as f:
        json.dump(g, f, indent=1)
    print(f"e2_experience_composition: {len(cells)} cells x {N_SEEDS} seeds = {len(cells) * N_SEEDS} sessions")


if __name__ == "__main__":
    main()
