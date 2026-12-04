"""The figures of version 8 with Chinese labels, for the Chinese version of the paper.

The drawing code is that of figures.py, unchanged: this script imports it, replaces the text of every
label as it is set (a table of the English strings and their Chinese counterparts) and switches the
font to one that has Chinese glyphs. Numbers, data and layout are those of the English figures.

Usage: the same arguments as figures.py, with an output folder of its own, e.g.
  python figures_zh.py paths <g1_periods_csv> <g1_rounds_csv> ../paper_v8/figures_zh
A label that has no entry in the table is left in English and listed at the end.
"""
import re
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.text as mtext

import figures

ASSET = {"Linear Declining": "线性下降", "Perpetual": "永续", "Linear Growth": "线性增长", "Cyclical": "周期",
         "Random Walk": "随机游走", "Jump/Crash": "跳跃/崩盘"}

EXACT = {
    "Reference value": "参考价值",
    "Mean transaction price (band: 10th to 90th percentile of sessions)": "平均成交价（色带：各场的第 10 至第 90 百分位）",
    "Mean belief of all traders (logged)": "全体交易者的平均信念（记录值）",
    "Mean belief of new traders": "新交易者的平均信念",
    "Mean belief of experienced traders": "有经验交易者的平均信念",
    "Mean belief predicted by the recursion": "递推式预测的平均信念",
    "Period": "期",
    "Cents": "美分",
    "Reference value (mean; band: 10th to 90th percentile of sessions)": "参考价值（均值；色带：各场的第 10 至第 90 百分位）",
    "Traders' model value": "交易者的模型价值",
    "Reference value: mean (band: 10th to 90th percentile)": "参考价值：均值（色带：第 10 至第 90 百分位）",
    "Mean transaction price": "平均成交价",
    "Belief gap predicted by the recursion (per cent)": "递推式预测的信念差距（%）",
    "Simulated tick measure, mean of 200 sessions (per cent)": "模拟的时点度量，200 场均值（%）",
    "45° line": "45° 线",
    "Belief gap predicted by the recursion": "递推式预测的信念差距",
    "Simulated tick measure (mean, 95% interval)": "模拟的时点度量（均值，95% 区间）",
    r"Self-weight $\omega$": r"自身权重 $\omega$",
    "Per cent": "%",
    "Mean belief gap predicted": "预测的平均信念差距",
    "Mean belief gap logged": "记录的平均信念差距",
    "Tick measure of prices (mean, 95% interval)": "价格的时点度量（均值，95% 区间）",
    "Test round, per cent": "测试轮，%",
    "Share of experienced traders in the test round": "测试轮中有经验交易者的比例",
    "Weight set by hand (mean over the other training assets)": "人为设定的权重（对其余训练资产取均值）",
    "Training asset under the coded rule": "代码规则下的训练资产",
    "Transfer weight": "迁移权重",
    "Mixed round, per cent": "混合轮，%",
}
EXACT.update(ASSET)

TITLE = re.compile(r"^(.+), round (\d+)( \((half|all) new traders\))?$")
UNTRANSLATED = set()


def tr(s):
    if not isinstance(s, str) or not s.strip():
        return s
    if s in EXACT:
        return EXACT[s]
    m = TITLE.match(s)
    if m and m.group(1) in ASSET:
        tail = {"half": "（一半为新交易者）", "all": "（全部为新交易者）"}.get(m.group(4), "")
        return "%s，第 %s 轮%s" % (ASSET[m.group(1)], m.group(2), tail)
    if re.search(r"[A-Za-z]{3,}", s) and not re.search(r"[一-鿿]", s) and not s.startswith("_") and not re.fullmatch(r"[A-Z]{2}(, [A-Z]{2})*", s):
        UNTRANSLATED.add(s)
    return s


_set_text = mtext.Text.set_text


def set_text_zh(self, s):
    return _set_text(self, tr(s))


mtext.Text.set_text = set_text_zh

plt.rcParams.update({"font.family": ["SimSun"], "axes.unicode_minus": False, "mathtext.fontset": "stix"})

if __name__ == "__main__":
    figures.main()
    if UNTRANSLATED:
        print("left in English:", sorted(UNTRANSLATED))
