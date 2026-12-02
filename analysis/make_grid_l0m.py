"""Write grid L0m: the coded menu with a chooser matched to the model's choices.

For every cell of L1 (plan x asset) the chooser picks BID, ASK_1 or HOLD at random with the shares that
the model showed in the same plan, asset and round (results/llm_shares.csv, written by tables_llm.py).
No model is called: the grid has model "mock" and costs nothing.

Usage: python make_grid_l0m.py <llm_shares_csv> <out_json> [n_seeds]
"""
import json
import sys

import pandas as pd

ASSETS = {"LD": "linearDeclining", "CP": "constantPerpetual", "LG": "linearGrowth", "CY": "cyclicalSine",
          "RW": "randomWalk", "JC": "jumpCrash"}


def main():
    shares_csv, out = sys.argv[1], sys.argv[2]
    n = int(sys.argv[3]) if len(sys.argv) > 3 else 200
    s = pd.read_csv(shares_csv)
    cells = []
    for plan in ("III", "II"):
        for short, asset in ASSETS.items():
            x = s[(s["plan_s"] == plan) & (s["asset_s"] == short)]
            if x.empty:
                continue
            by_round = {str(int(r["round"])): {"bid": round(float(r["bid_share"]), 6), "ask": round(float(r["ask_share"]), 6)} for _, r in x.iterrows()}
            cells.append(dict(name=f"{short}__matched{plan}", config={"preAsset": asset},
                              llm={"plan": plan, "arm": "coded", "mockShares": by_round}))
    g = dict(name="l0m_menu_matched", seeds={"from": 1, "to": n}, llm={"model": "mock"}, cells=cells)
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(g, f, indent=1)
    print(f"l0m_menu_matched: {len(cells)} cells x {n} seeds = {len(cells) * n} sessions (mock, no cost)")


if __name__ == "__main__":
    main()
