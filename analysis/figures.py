"""Figures for version 8. Static PDF output for print; identity is carried by line style and
direct labels as well as by colour (palette validated with the dataviz validator, light mode).

Usage:
  python figures.py paths      <g1_periods_csv> <g1_rounds_csv> <out_dir>
  python figures.py predsim    <g1_decomp_csv> [<g4_decomp_csv>] <out_dir>
  python figures.py omega      <g4_rounds_csv> <analytic_prediction_csv> <out_dir>
  python figures.py composition <g3_rounds_csv> <g3_decomp_csv> <out_dir>
  python figures.py transfer   <g2_rounds_csv> <g4a_rounds_csv> <out_dir>
"""
import os
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from analytic_prediction import belief_path, fv_path
from common import ASSETS, DETERMINISTIC, LABEL, SHORT, load_rounds, mean_ci

INK = "#191919"
INK2 = "#666666"
GRID = "#e7e7e7"
AXIS = "#c2c2c2"
BLUE, ORANGE, AQUA, YELLOW = "#257de0", "#f47230", "#00b894", "#f2a600"
REF = "#444444"

plt.rcParams.update({
    "font.family": "serif", "font.size": 9, "axes.edgecolor": AXIS, "axes.labelcolor": INK2,
    "xtick.color": INK2, "ytick.color": INK2, "axes.titlesize": 9.5, "axes.titlecolor": INK,
    "axes.spines.top": False, "axes.spines.right": False, "axes.grid": True, "grid.color": GRID,
    "grid.linewidth": 0.6, "legend.frameon": False, "legend.fontsize": 8, "pdf.fonttype": 42,
    "lines.linewidth": 1.6,
})


def save(fig, path):
    fig.savefig(path, bbox_inches="tight")
    preview = os.environ.get("FIG_PNG_DIR")  # optional PNG copies for looking at the layout
    if preview:
        os.makedirs(preview, exist_ok=True)
        fig.savefig(os.path.join(preview, os.path.basename(path)[:-4] + ".png"), bbox_inches="tight", dpi=110)
    plt.close(fig)
    print("wrote", path)


def fig_paths(periods_csv, rounds_csv, out_dir):
    """Reference value, mean transaction price, mean belief and the predicted belief, by asset and round."""
    from analytic_mixed import mixed_paths

    p = pd.read_csv(periods_csv)
    r = pd.read_csv(rounds_csv)
    p = p[p["cell"].str.endswith("__base")]
    # Deviations from the reference value, in cents: the levels overlap too closely to be read.
    fig, axes = plt.subplots(4, 2, figsize=(7.0, 8.4), sharex=True, sharey="row")
    for i, a in enumerate(DETERMINISTIC):
        cell = f"{SHORT[a]}-{SHORT[a]}__base"
        g = p[p["cell"] == cell]
        for j, rnd in enumerate((1, 4)):
            ax = axes[i, j]
            x = g[g["round"] == rnd]
            if x.empty:
                continue
            nn = x["nNoviceAgentTicks"].fillna(0)
            nv = x["nVetAgentTicks"].fillna(0)
            x = x.assign(vbar=(x["postMeanNovice"].fillna(0) * nn + x["postMeanVet"].fillna(0) * nv) / (nn + nv))
            x = x.assign(dp=x["vwap"] - x["fv"], db=x["vbar"] - x["fv"], dn=x["postMeanNovice"] - x["fv"], dv=x["postMeanVet"] - x["fv"])
            by = x.groupby("period")
            t = np.array(sorted(x["period"].unique()))
            fv = np.array(fv_path(a))
            ax.axhline(0, color=REF, linewidth=1.2, label="Reference value")
            ax.fill_between(t, by["dp"].quantile(0.10), by["dp"].quantile(0.90), color=BLUE, alpha=0.15, linewidth=0)
            ax.plot(t, by["dp"].mean(), color=BLUE, linewidth=1.7, label="Mean transaction price (band: 10th to 90th percentile of sessions)")
            ax.plot(t, by["db"].mean(), color=ORANGE, linewidth=1.4, linestyle=(0, (4, 2)), label="Mean belief of all traders (logged)")
            if rnd == 1:
                pred = np.array(belief_path(list(fv), 0.6)) - fv
            else:
                pred = np.array(mixed_paths(list(fv), 5, 5, 0.6, 0.9)[2])
                ax.plot(t, by["dn"].mean(), color=INK2, linewidth=0.9, linestyle=(0, (3, 1, 1, 1)), label="Mean belief of new traders")
                ax.plot(t, by["dv"].mean(), color=INK2, linewidth=0.9, linestyle=(0, (6, 2)), label="Mean belief of experienced traders")
            ax.plot(t, pred, color=AQUA, linewidth=1.3, linestyle=(0, (1, 1.5)), label="Mean belief predicted by the recursion")
            ax.set_title(f"{LABEL[a]}, round {rnd}" + (" (half new traders)" if rnd == 4 else " (all new traders)"), loc="left")
            if i == 3:
                ax.set_xlabel("Period")
            if j == 0:
                ax.set_ylabel("Cents")
            ax.set_xticks([1, 5, 10, 15, 20])
    h, l = axes[0, 1].get_legend_handles_labels()
    fig.legend(h, l, loc="lower center", ncol=2, bbox_to_anchor=(0.5, -0.06))
    fig.tight_layout(rect=(0, 0.02, 1, 1))
    save(fig, f"{out_dir}/fig_paths.pdf")

    # Levels of the reference value and of the traders' model value, six assets.
    q = pd.read_csv(periods_csv)
    q = q[q["cell"].str.endswith("__base") & (q["round"] == 1)]
    fig, axes = plt.subplots(2, 3, figsize=(7.0, 4.2), sharex=True)
    for ax, a in zip(axes.ravel(), ASSETS):
        x = q[q["cell"] == f"{SHORT[a]}-{SHORT[a]}__base"]
        if x.empty:
            continue
        by = x.groupby("period")
        t = np.array(sorted(x["period"].unique()))
        if a in ("randomWalk", "jumpCrash"):
            ax.fill_between(t, by["fv"].quantile(0.10), by["fv"].quantile(0.90), color=REF, alpha=0.13, linewidth=0)
        ax.plot(t, by["fv"].mean(), color=REF, linewidth=1.5, label="Reference value (mean; band: 10th to 90th percentile of sessions)")
        ax.plot(t, by["fvTilde"].mean(), color=AQUA, linewidth=1.3, linestyle=(0, (1, 1.5)), label="Traders' model value")
        ax.set_title(LABEL[a], loc="left")
        ax.set_xticks([1, 5, 10, 15, 20])
    for ax in axes[1]:
        ax.set_xlabel("Period")
    for ax in axes[:, 0]:
        ax.set_ylabel("Cents")
    h, l = axes[1, 2].get_legend_handles_labels()
    fig.legend(h, l, loc="lower center", ncol=2, bbox_to_anchor=(0.5, -0.07))
    fig.tight_layout(rect=(0, 0.02, 1, 1))
    save(fig, f"{out_dir}/fig_fv.pdf")

    # The two stochastic assets: reference value against the traders' model value.
    p2 = pd.read_csv(periods_csv)
    fig, axes = plt.subplots(1, 2, figsize=(7.0, 2.9))
    for ax, a in zip(axes, ("randomWalk", "jumpCrash")):
        x = p2[(p2["cell"] == f"{SHORT[a]}-{SHORT[a]}__base") & (p2["round"] == 1)]
        if x.empty:
            continue
        by = x.groupby("period")
        t = np.array(sorted(x["period"].unique()))
        ax.fill_between(t, by["fv"].quantile(0.10), by["fv"].quantile(0.90), color=REF, alpha=0.12, linewidth=0)
        ax.plot(t, by["fv"].mean(), color=REF, linewidth=1.4, label="Reference value: mean (band: 10th to 90th percentile)")
        ax.plot(t, by["fvTilde"].mean(), color=AQUA, linewidth=1.3, linestyle=(0, (1, 1.5)), label="Traders' model value")
        ax.plot(t, by["vwap"].mean(), color=BLUE, linewidth=1.6, label="Mean transaction price")
        ax.set_title(f"{LABEL[a]}, round 1", loc="left")
        ax.set_xlabel("Period")
        ax.set_xticks([1, 5, 10, 15, 20])
    axes[0].set_ylabel("Cents")
    h, l = axes[0].get_legend_handles_labels()
    fig.legend(h, l, loc="lower center", ncol=1, bbox_to_anchor=(0.5, -0.22))
    fig.tight_layout()
    save(fig, f"{out_dir}/fig_stochastic.pdf")


def fig_predsim(decomp_csvs, out_dir):
    """Predicted belief gap against the simulated tick measure, one point per cell and round."""
    d = pd.concat([pd.read_csv(f) for f in decomp_csvs], ignore_index=True)
    d = d[d["asset"].isin(DETERMINISTIC)]
    d = d[~d["cell"].str.contains("alpha0")]
    g = d.groupby(["cell", "round", "asset"], as_index=False)[["pred_gap", "tick", "belief_gap"]].mean()
    fig, ax = plt.subplots(figsize=(4.6, 4.2))
    marks = {"linearDeclining": ("o", BLUE), "constantPerpetual": ("s", YELLOW), "linearGrowth": ("^", ORANGE), "cyclicalSine": ("D", AQUA)}
    lim = [min(g["pred_gap"].min(), g["tick"].min()) - 1, max(g["pred_gap"].max(), g["tick"].max()) + 1]
    ax.plot(lim, lim, color=AXIS, linewidth=1.0, zorder=1)
    for a, (m, c) in marks.items():
        x = g[g["asset"] == a]
        ax.scatter(x["pred_gap"], x["tick"], marker=m, s=26, facecolor=c, edgecolor="white", linewidth=0.6, label=LABEL[a], zorder=3)
    ax.set_xlabel("Belief gap predicted by the recursion (per cent)")
    ax.set_ylabel("Simulated tick measure, mean of 200 sessions (per cent)")
    ax.set_xlim(lim)
    ax.set_ylim(lim)
    ax.legend(loc="upper left")
    ax.text(lim[1] - 0.3, lim[1] - 1.6, "45° line", color=INK2, ha="right", fontsize=8)
    save(fig, f"{out_dir}/fig_predsim.pdf")
    g.to_csv(f"{out_dir}/fig_predsim_data.csv", index=False, float_format="%.5g")


def fig_omega(g4_rounds_csv, analytic_csv, out_dir):
    """Dose-response of round-1 mispricing in the self-weight, with the analytic curve."""
    d = load_rounds(g4_rounds_csv)
    d = d[d["cell"].str.contains("omegaFixed") & (d["round"] == 1)]
    fig, axes = plt.subplots(1, 4, figsize=(7.2, 2.5), sharex=True)
    ws = np.linspace(0.5, 1.0, 51)
    rows = []
    for ax, a in zip(axes, DETERMINISTIC):
        x = d[d["asset"] == a]
        pts = []
        for w, g in x.groupby("omegaFixed"):
            s = mean_ci(g["signedPct"])
            pts.append((w, s["mean"], s["lo"], s["hi"]))
            rows.append(dict(asset=a, omega=w, mean=s["mean"], lo=s["lo"], hi=s["hi"], n=s["n"]))
        fv = np.array(fv_path(a))
        curve = [100 * np.mean((np.array(belief_path(list(fv), w)) - fv) / fv) for w in ws]
        ax.plot(ws, curve, color=AQUA, linewidth=1.3, linestyle=(0, (1, 1.5)), label="Belief gap predicted by the recursion")
        if pts:
            pts = np.array(sorted(pts))
            ax.errorbar(pts[:, 0], pts[:, 1], yerr=[pts[:, 1] - pts[:, 2], pts[:, 3] - pts[:, 1]], fmt="o", color=BLUE,
                        markersize=4, linewidth=1.0, capsize=2, label="Simulated tick measure (mean, 95% interval)")
        ax.axhline(0, color=AXIS, linewidth=0.8)
        ax.set_title(LABEL[a], loc="left")
        ax.set_xlabel(r"Self-weight $\omega$")
    axes[0].set_ylabel("Per cent")
    h, l = axes[0].get_legend_handles_labels()
    fig.legend(h, l, loc="lower center", ncol=2, bbox_to_anchor=(0.5, -0.12))
    fig.tight_layout()
    save(fig, f"{out_dir}/fig_omega.pdf")
    pd.DataFrame(rows).to_csv(f"{out_dir}/fig_omega_data.csv", index=False, float_format="%.5g")


def fig_composition(g3_rounds_csv, g3_decomp_csv, out_dir):
    """Mixed-round mispricing against the share of experienced traders."""
    d = load_rounds(g3_rounds_csv)
    dec = pd.read_csv(g3_decomp_csv)
    d = d[d["round"] == 4]
    dec = dec[dec["round"] == 4]
    fig, axes = plt.subplots(1, 4, figsize=(7.2, 2.6), sharex=True)
    rows = []
    for ax, a in zip(axes, DETERMINISTIC):
        x = d[d["asset"] == a]
        y = dec[dec["asset"] == a]
        pts = []
        for srr, g in x.groupby("srr"):
            s = mean_ci(g["signedPct"])
            gd = y[y["cell"].isin(g["cell"].unique())]
            pts.append((1 - srr, s["mean"], s["lo"], s["hi"], gd["belief_gap"].mean(), gd["pred_gap"].mean()))
            rows.append(dict(asset=a, share_experienced=1 - srr, tick=s["mean"], lo=s["lo"], hi=s["hi"], n=s["n"],
                             belief_gap=gd["belief_gap"].mean(), pred_gap=gd["pred_gap"].mean()))
        pts = np.array(sorted(pts))
        ax.plot(pts[:, 0], pts[:, 5], color=AQUA, linewidth=1.3, linestyle=(0, (1, 1.5)), label="Mean belief gap predicted")
        ax.plot(pts[:, 0], pts[:, 4], color=ORANGE, linewidth=1.3, linestyle=(0, (4, 2)), label="Mean belief gap logged")
        ax.errorbar(pts[:, 0], pts[:, 1], yerr=[pts[:, 1] - pts[:, 2], pts[:, 3] - pts[:, 1]], fmt="o-", color=BLUE,
                    markersize=3.5, linewidth=1.2, capsize=2, label="Tick measure of prices (mean, 95% interval)")
        ax.axhline(0, color=AXIS, linewidth=0.8)
        ax.set_title(LABEL[a], loc="left")
        ax.set_xticks([0, 0.5, 1.0])
    axes[0].set_ylabel("Test round, per cent")
    fig.supxlabel("Share of experienced traders in the test round", fontsize=9, color=INK2)
    h, l = axes[0].get_legend_handles_labels()
    fig.legend(h, l, loc="lower center", ncol=3, bbox_to_anchor=(0.5, -0.14))
    fig.tight_layout()
    save(fig, f"{out_dir}/fig_composition.pdf")
    pd.DataFrame(rows).to_csv(f"{out_dir}/fig_composition_data.csv", index=False, float_format="%.5g")


def fig_transfer(g2_rounds_csv, g4a_rounds_csv, out_dir):
    """Mixed-round mispricing of each test asset against the transfer weight."""
    c = load_rounds(g2_rounds_csv)
    v = load_rounds(g4a_rounds_csv)
    c = c[c["round"] == 4]
    v = v[v["round"] == 4]
    fig, axes = plt.subplots(1, 4, figsize=(7.4, 2.7), sharex=True)
    rows = []
    for ax, a in zip(axes, DETERMINISTIC):
        x = v[v["postAsset"] == a]
        pts = []
        for w, g in x.groupby("transferWeight"):
            s = mean_ci(g.groupby("seed")["signedPct"].mean())
            pts.append((w, s["mean"], s["lo"], s["hi"]))
            rows.append(dict(test_asset=a, kind="forced weight, all training assets pooled", weight=w, mean=s["mean"], lo=s["lo"], hi=s["hi"], n=s["n"]))
        pts = np.array(sorted(pts))
        ax.plot(pts[:, 0], pts[:, 1], color=BLUE, linewidth=1.4, marker="o", markersize=3.5, label="Weight set by hand (mean over the other training assets)")
        y = c[c["postAsset"] == a]
        groups = {}
        for pre in ASSETS:
            g = y[y["preAsset"] == pre]
            if g.empty:
                continue
            w = float(g["transferWeightApplied"].dropna().iloc[0])
            s = mean_ci(g["signedPct"])
            groups.setdefault(round(w, 3), []).append((pre, s["mean"]))
            ax.scatter([w], [s["mean"]], marker="D", s=22, facecolor=ORANGE, edgecolor="white", linewidth=0.6, zorder=4,
                       label="Training asset under the coded rule" if not rows or rows[-1].get("test_asset") != a or rows[-1]["kind"].startswith("forced") else None)
            rows.append(dict(test_asset=a, kind=f"coded rule, trained on {pre}", weight=w, mean=s["mean"], lo=s["lo"], hi=s["hi"], n=s["n"]))
        # one label per group of training assets that share a weight, placed on the free side of the line
        for w, members in groups.items():
            ym = float(np.mean([m for _, m in members]))
            lo = pts[pts[:, 0] <= w + 1e-9][-1] if w > 0 else pts[0]
            hi = pts[pts[:, 0] >= w - 1e-9][0] if w < 1 else pts[-1]
            if w <= 0:
                lo, hi = pts[0], pts[1]
            elif w >= 1:
                lo, hi = pts[-2], pts[-1]
            rising = hi[1] > lo[1]
            if w >= 1:
                off, ha, va = ((-5, 5) if rising else (-5, -5)), "right", ("bottom" if rising else "top")
            else:
                off, ha, va = ((5, -5) if rising else (5, 5)), "left", ("top" if rising else "bottom")
            ax.annotate(", ".join(SHORT[pre] for pre, _ in members), (w, ym), textcoords="offset points", xytext=off, ha=ha, va=va,
                        fontsize=7, color=INK2)
        ax.axhline(0, color=AXIS, linewidth=0.8)
        ax.set_title(LABEL[a], loc="left")
        ax.set_xlabel("Transfer weight")
        ax.set_xticks([0, 0.5, 1.0])
        ax.margins(x=0.12, y=0.18)
    axes[0].set_ylabel("Mixed round, per cent")
    h, l = axes[0].get_legend_handles_labels()
    fig.legend(h, l, loc="lower center", ncol=2, bbox_to_anchor=(0.5, -0.12))
    fig.tight_layout()
    save(fig, f"{out_dir}/fig_transfer.pdf")
    pd.DataFrame(rows).to_csv(f"{out_dir}/fig_transfer_data.csv", index=False, float_format="%.5g")


def main():
    cmd = sys.argv[1]
    if cmd == "paths":
        fig_paths(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == "predsim":
        fig_predsim(sys.argv[2:-1], sys.argv[-1])
    elif cmd == "omega":
        fig_omega(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == "composition":
        fig_composition(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == "transfer":
        fig_transfer(sys.argv[2], sys.argv[3], sys.argv[4])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
