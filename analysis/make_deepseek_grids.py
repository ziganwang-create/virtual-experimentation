"""Write the grid of the sessions with a second provider's model (replication/BRIEF_DEEPSEEK.md).

  d12_free_deepseek   six cells: the free-price arm of Section 7 in the three markets, without the
                      consensus line (the arm as run on 2 December 2026) and with it

One grid and one invocation for both arms: batch_llm.js launches sessions seed by seed, so the control
and the treatment of a seed run side by side and on the same model build. Seeds start at 1, as in the
earlier grids, so that each session is paired by seed with its twin and with the sessions of the three
earlier models.

Usage: python make_deepseek_grids.py <out_dir>
"""
import json
import sys
from pathlib import Path

MARKETS = ["falling", "flat", "rising"]
# Model name and provider entry as in platform/js/ai.js (provider 'deepseek': the provider's own address,
# thinking switched off). The name is an alias; on 3 December 2026 the provider's documentation said it
# is served by DeepSeek-V4.1-Flash-1017. The served model and the system fingerprint are stored with
# every answer, and the batch stops if a second model name appears.
LLM = {"model": "deepseek-flash", "provider": "deepseek"}
N_SEEDS = 3


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    cells = []
    for m in MARKETS:
        cells.append(dict(name=f"{m}__free_dsflash", config={"preAsset": "linearDeclining"},
                          llm={"plan": "III", "arm": "free", "market": m, "promptVariant": "lab"}))
        cells.append(dict(name=f"{m}__consensus_dsflash", config={"preAsset": "linearDeclining"},
                          llm={"plan": "III", "arm": "free", "market": m, "promptVariant": "lab", "consensus": True}))
    g = dict(name="d12_free_deepseek", seeds={"from": 1, "to": N_SEEDS}, llm=LLM, cells=cells)
    with open(out / "d12_free_deepseek.json", "w", encoding="utf-8", newline="\n") as f:
        json.dump(g, f, indent=1)
    print(f"d12_free_deepseek: {len(cells)} cells x {N_SEEDS} seeds = {len(cells) * N_SEEDS} sessions")


if __name__ == "__main__":
    main()
