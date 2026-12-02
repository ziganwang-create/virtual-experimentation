"""Belief-inertia prediction for a round that mixes novices and veterans (equation hetero in the paper).

Two groups in a market of N traders: n0 novices with self-weight w0 and n1 = N - n0 veterans with
self-weight w1. Each trader blends its prior with the mean report of the OTHER traders one period
earlier, so for deterministic reference paths the expected gaps obey

    D_a,t = (1 - w0) * ( ((n0 - 1) D_a,t-1 + n1 D_b,t-1) / (N - 1) - dFV_t )      novices
    D_b,t = (1 - w1) * ( (n0 D_a,t-1 + (n1 - 1) D_b,t-1) / (N - 1) - dFV_t )      veterans

with D_a,1 = D_b,1 = 0. The population mean gap is (n0 D_a + n1 D_b) / N.

Output: one row per asset and replacement rate, with the round-level tick-style measure
(mean of D_t / FV_t), RD, and the group-specific measures.

Usage: python analytic_mixed.py <out_csv> [N=10] [w0=0.6] [w1=0.9]
"""
import csv
import sys

from analytic_prediction import fv_path

ASSETS = ["linearDeclining", "constantPerpetual", "linearGrowth", "cyclicalSine"]


def mixed_paths(fv, n0, n1, w0, w1):
    n = n0 + n1
    da, db = [0.0], [0.0]
    for t in range(1, len(fv)):
        dfv = fv[t] - fv[t - 1]
        a_prev, b_prev = da[-1], db[-1]
        others_a = ((n0 - 1) * a_prev + n1 * b_prev) / (n - 1) if n0 > 0 else 0.0
        others_b = (n0 * a_prev + (n1 - 1) * b_prev) / (n - 1) if n1 > 0 else 0.0
        da.append((1 - w0) * (others_a - dfv) if n0 > 0 else 0.0)
        db.append((1 - w1) * (others_b - dfv) if n1 > 0 else 0.0)
    mean = [(n0 * a + n1 * b) / n for a, b in zip(da, db)]
    return da, db, mean


def rel(d, fv):
    return 100 * sum(x / f for x, f in zip(d, fv)) / len(fv)


def rd(d, fv):
    return 100 * (sum(d) / len(d)) / (sum(fv) / len(fv))


def main():
    out = sys.argv[1]
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 10
    w0 = float(sys.argv[3]) if len(sys.argv) > 3 else 0.6
    w1 = float(sys.argv[4]) if len(sys.argv) > 4 else 0.9
    rows = []
    for a in ASSETS:
        fv = fv_path(a)
        for n0 in range(0, n + 1):
            da, db, mean = mixed_paths(fv, n0, n - n0, w0, w1)
            rows.append({
                "asset": a, "N": n, "n_novice": n0, "srr": round(n0 / n, 4), "w_novice": w0, "w_veteran": w1,
                "signed_pct_all": round(rel(mean, fv), 4), "rd_pct_all": round(rd(mean, fv), 4),
                "signed_pct_novice": round(rel(da, fv), 4) if n0 > 0 else "",
                "signed_pct_veteran": round(rel(db, fv), 4) if n0 < n else "",
            })
    with open(out, "w", newline="", encoding="utf-8") as f:
        wr = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        wr.writeheader()
        wr.writerows(rows)
    for r in rows:
        if r["n_novice"] in (0, 2, 3, 4, 5, 10):
            print(f"{r['asset']:18s} novices={r['n_novice']:2d}/{n}  all={r['signed_pct_all']:6.2f}%  "
                  f"RD={r['rd_pct_all']:6.2f}%  novice={r['signed_pct_novice']}  veteran={r['signed_pct_veteran']}")


if __name__ == "__main__":
    main()
