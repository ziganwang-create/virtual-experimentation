"""Write the grids for the language-model sessions (replication/batch_llm.js).

  l0_menu_random   the coded action menu with a chooser that picks uniformly at random among the
                   actions it is offered (no model, no cost): what the menu produces by itself
  l1_coded         the platform's Plan II and Plan III as coded, six assets
  l2_free_<tag>    the free-price arm on the three payoff-consistent markets (replication/free_markets.js),
                   one grid per model; l2_free_plain is the second wording of the prompt

Usage: python make_llm_grids.py <out_dir>
"""
import json
import sys
from pathlib import Path

ASSETS = {"LD": "linearDeclining", "CP": "constantPerpetual", "LG": "linearGrowth", "CY": "cyclicalSine",
          "RW": "randomWalk", "JC": "jumpCrash"}
# Dated snapshots, so that the model is fixed before the runs. gpt-5.4-nano is the platform's default
# (js/ai.js); the alias was served as the snapshot below in the pilot of 2 December 2026.
BASE_MODEL = "gpt-5.4-nano-2026-03-17"
# free arm: (tag, model, sessions per market, prompt variant)
FREE_MODELS = [("nano", "gpt-5.4-nano-2026-03-17", 20, "lab"), ("mini", "gpt-5.4-mini-2026-03-17", 20, "lab"),
               ("full", "gpt-5.4-2026-03-05", 5, "lab"), ("plain", "gpt-5.4-nano-2026-03-17", 10, "plain")]
MARKETS = ["falling", "flat", "rising"]
N_CODED = 10
N_RANDOM = 200


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    grids = {
        "l0_menu_random": dict(seeds={"from": 1, "to": N_RANDOM}, llm={"model": "mock"},
                               cells=[dict(name=f"{s}__menuRandom", config={"preAsset": a}, llm={"plan": "III", "arm": "coded"})
                                      for s, a in ASSETS.items()]),
        "l1_coded": dict(seeds={"from": 1, "to": N_CODED}, llm={"model": BASE_MODEL},
                         cells=[dict(name=f"{s}__coded{p}", config={"preAsset": a}, llm={"plan": p, "arm": "coded"})
                                for p in ("III", "II") for s, a in ASSETS.items()]),
    }
    for tag, model, n, variant in FREE_MODELS:
        grids[f"l2_free_{tag}"] = dict(seeds={"from": 1, "to": n}, llm={"model": model},
                                       cells=[dict(name=f"{m}__free_{tag}", config={"preAsset": "linearDeclining"},
                                                   llm={"plan": "III", "arm": "free", "market": m, "promptVariant": variant})
                                              for m in MARKETS])
    for name, g in grids.items():
        g = dict(name=name, **g)
        with open(out / f"{name}.json", "w", encoding="utf-8", newline="\n") as f:
            json.dump(g, f, indent=1)
        n = g["seeds"]["to"] - g["seeds"]["from"] + 1
        print(f"{name}: {len(g['cells'])} cells x {n} seeds = {len(g['cells']) * n} sessions")


if __name__ == "__main__":
    main()
