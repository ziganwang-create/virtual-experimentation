"""Shared names and helpers for the analysis scripts."""
import numpy as np
import pandas as pd

ASSETS = ["linearDeclining", "constantPerpetual", "linearGrowth", "cyclicalSine", "randomWalk", "jumpCrash"]
DETERMINISTIC = ASSETS[:4]
SHORT = {"linearDeclining": "LD", "constantPerpetual": "CP", "linearGrowth": "LG",
         "cyclicalSine": "CY", "randomWalk": "RW", "jumpCrash": "JC"}
LABEL = {"linearDeclining": "Linear Declining", "constantPerpetual": "Perpetual", "linearGrowth": "Linear Growth",
         "cyclicalSine": "Cyclical", "randomWalk": "Random Walk", "jumpCrash": "Jump/Crash"}
FROM_SHORT = {v: k for k, v in SHORT.items()}
V7_BLOCK = {"linearDeclining": "Linear Declining", "constantPerpetual": "Perpetual", "linearGrowth": "Linear Growth",
            "cyclicalSine": "Cyclical", "randomWalk": "Random Walk", "jumpCrash": "Jump Crash"}
PCT = ["signedPct", "absPct", "signedPctOverP", "tradeSignedPct", "RD", "RAD"]


def load_rounds(path):
    d = pd.read_csv(path)
    for c in PCT:
        if c in d.columns:
            d[c] = 100.0 * d[c]
    return d


def mean_ci(x):
    """Mean, standard error and 95% normal interval of session-level values."""
    x = np.asarray(pd.to_numeric(pd.Series(x), errors="coerce").dropna(), dtype=float)
    n = len(x)
    if n == 0:
        return dict(n=0, mean=np.nan, sd=np.nan, se=np.nan, lo=np.nan, hi=np.nan)
    m = x.mean()
    sd = x.std(ddof=1) if n > 1 else np.nan
    se = sd / np.sqrt(n) if n > 1 else np.nan
    return dict(n=n, mean=m, sd=sd, se=se, lo=m - 1.96 * se, hi=m + 1.96 * se)


def paired_diff(a, b):
    """Paired difference a - b over the common index (seed). Returns stats of the differences."""
    j = pd.concat([a.rename("a"), b.rename("b")], axis=1, join="inner").dropna()
    d = j["a"] - j["b"]
    s = mean_ci(d)
    s["share_pos"] = float((d > 0).mean()) if len(d) else np.nan
    return s


def f2(x, digits=2):
    """LaTeX number with a proper minus sign."""
    if x is None or (isinstance(x, float) and not np.isfinite(x)):
        return "--"
    s = f"{x:.{digits}f}"
    if float(s) == 0:
        s = f"{0:.{digits}f}"
    return s.replace("-", "$-$")


def ci(lo, hi, digits=2):
    return f"[{f2(lo, digits)}, {f2(hi, digits)}]"


def write(path, lines):
    """Write a LaTeX fragment. A threeparttable (tabular plus notes) is wrapped in \\fitwidth{...}
    (defined in the paper's preamble), which shrinks it to the text width when it is wider and leaves
    it alone otherwise. The caption is moved in front of the threeparttable so that it is not scaled.
    (Wrapping the tabular alone does not work: threeparttable measures the tabular with its own
    grouping and breaks when the tabular sits inside another box.)"""
    caption = [ln for ln in lines if ln.startswith(r"\caption") and r"\begin{threeparttable}" in lines]
    out = []
    for ln in lines:
        if ln in caption:
            continue
        if ln.startswith(r"\begin{threeparttable}"):
            out.extend(caption)
            out.append(r"\fitwidth{%")
            out.append(ln)
        elif ln.startswith(r"\end{threeparttable}"):
            out.append(ln + "%")
            out.append("}")
        else:
            out.append(ln)
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(out) + "\n")
    print("wrote", path)
