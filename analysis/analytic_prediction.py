"""Belief-inertia prediction for the deterministic assets.

Mean posterior with a common self-weight omega, alpha = 1, exact reports, no floor:
    V_1 = FV_1,   V_t = omega * FV_t + (1 - omega) * V_{t-1}   (t >= 2)
Gap D_t = V_t - FV_t.  Round-level statistics computed from the gap:
    signed  = mean_t D_t / FV_t          (the platform's measure, if price = mean belief
                                          and every period carries equal weight)
    over_p  = mean_t D_t / V_t
    RD      = mean_t D_t / mean_t FV_t   (Stoeckl, Huber and Kirchler 2010)
    RAD     = mean_t |D_t| / mean_t FV_t

The FV paths are copied from platform/js/assets.js (init functions), T = 20:
    linearDeclining   FV_t = 5 (T - t + 1)
    constantPerpetual FV_t = 100
    linearGrowth      FV_t = (2 + 0.3 t) / 0.05
    cyclicalSine      FV_t = (5 + 2 sin(2 pi (t - 1) / 10)) / 0.05

Usage: python analytic_prediction.py <out_csv>
"""
import csv
import math
import sys

T = 20
R = 0.05


def fv_path(asset):
    if asset == "linearDeclining":
        return [5.0 * (T - t + 1) for t in range(1, T + 1)]
    if asset == "constantPerpetual":
        return [100.0] * T
    if asset == "linearGrowth":
        return [(2 + 0.3 * t) / R for t in range(1, T + 1)]
    if asset == "cyclicalSine":
        return [(5 + 2 * math.sin(2 * math.pi * (t - 1) / 10)) / R for t in range(1, T + 1)]
    raise ValueError(asset)


def belief_path(fv, omega):
    v = [fv[0]]
    for t in range(1, len(fv)):
        v.append(omega * fv[t] + (1 - omega) * v[-1])
    return v


def stats(fv, v):
    d = [a - b for a, b in zip(v, fv)]
    mfv = sum(fv) / len(fv)
    return {
        "signed_pct": 100 * sum(x / f for x, f in zip(d, fv)) / len(fv),
        "over_p_pct": 100 * sum(x / p for x, p in zip(d, v)) / len(fv),
        "rd_pct": 100 * (sum(d) / len(d)) / mfv,
        "rad_pct": 100 * (sum(abs(x) for x in d) / len(d)) / mfv,
        "gap_last": d[-1],
        "gap_mean": sum(d) / len(d),
    }


def main():
    out = sys.argv[1]
    assets = ["linearDeclining", "constantPerpetual", "linearGrowth", "cyclicalSine"]
    omegas = [0.5, 0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.2]
    rows = []
    for a in assets:
        fv = fv_path(a)
        for w in omegas:
            s = stats(fv, belief_path(fv, w))
            rows.append({"asset": a, "omega": w, "fv_first": fv[0], "fv_last": fv[-1], **s})
    with open(out, "w", newline="", encoding="utf-8") as f:
        wr = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        wr.writeheader()
        for r in rows:
            wr.writerow({k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items()})
    for r in rows:
        print(f"{r['asset']:18s} omega={r['omega']:.1f}  signed={r['signed_pct']:7.2f}%  "
              f"overP={r['over_p_pct']:7.2f}%  RD={r['rd_pct']:6.2f}%  RAD={r['rad_pct']:5.2f}%  "
              f"gap_last={r['gap_last']:6.2f}")


if __name__ == "__main__":
    main()
