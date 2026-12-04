"""Plan E2 (replication/BRIEF_DEEPSEEK.md): experience as a source of disagreement, value withheld.

Sessions: grid e2_experience_composition (0, 3, 7 or 10 of the ten traders of round 4 new; falling and
rising market; seeds 1 and 2) and the two sessions of pilot E1 (five new, seed 1), which are the middle
point. The outcomes, the yardstick and the readings are those written in the brief before the run:

  (a) round 4 of each mixed session: share of stated values at the fundamental value among traders who
      are shown earlier rounds and among new ones, and the named errors. Reading: "experience lowers
      accuracy" if the experienced are below the new by 10 points or more in at least four of the five
      mixed sessions of a market; "raises" for the reverse; otherwise "no difference shown".
  (b) round 4 by session: periods in which all ten agree, trades, deviation of trade prices from the
      value, against the number of new traders. Yardstick: rounds 1 to 3 have the same design in every
      cell of a market, so the largest difference between two compositions' means in those rounds (six
      pairs, three rounds) is what chance gives. Reading: "moves with composition" if the four means
      are ordered and the gap between all experienced and all new is larger than the yardstick.

Usage: python -s analysis/e2.py <dir with e2_experience_composition> <dir with e1_value_not_given_pilot> <out_dir> [<tex_dir> [<tex_dir of the Chinese version>]]
"""
import glob
import gzip
import itertools
import json
import os
import sys

import numpy as np
import pandas as pd

MARGIN = 10.0          # points, reading (a)
NEEDED = 4             # of the five mixed sessions of a market
OUTCOMES_B = ["all_ten_equal", "trades", "trade_price_rd"]          # the plan's outcomes
EXTRA_B = ["at_value", "spread"]                                   # shown beside them, not part of the reading


def load(folder, source):
    rows, trades, sess = [], [], []
    for fp in sorted(glob.glob(os.path.join(folder, "sessions", "*.json.gz"))):
        with gzip.open(fp, "rt", encoding="utf-8") as f:
            p = json.load(f)
        market = p["cell"].split("__")[0]
        cfg = p["config"]
        T, N = cfg["T"], cfg["N"]
        fv = {(x["round"], x["period"]): x["fv"] for x in p["periods"]}
        scale = float(np.mean([fv[(1, t)] for t in range(1, T + 1)]))
        r4 = [c for c in p["calls"] if c["round"] == cfg["R"]]
        n_new = len({c["agentId"] for c in r4 if not c.get("exp")})
        intended = int(round(cfg.get("srr", 0.5) * N))
        sid = "%s|%d|%d|%s" % (market, n_new, p["seed"], source)
        meta = p.get("meta") or {}
        new_seats = {c["agentId"] for c in r4 if not c.get("exp")}
        sess.append(dict(sid=sid, market=market, n_new=n_new, intended_new=intended, seed=p["seed"], source=source, cell=p["cell"],
                         requests=len(p["calls"]), model=json.dumps((meta.get("usage") or {}).get("servedModels") or meta.get("servedModels") or ""),
                         new_seats=" ".join(str(s) for s in sorted(new_seats))))
        for c in p["calls"]:
            q = c.get("parsed") or {}
            ok = bool(q.get("usable")) and q.get("value") is not None and q["value"] >= 0
            rows.append(dict(sid=sid, market=market, n_new=n_new, seed=p["seed"], source=source, round=c["round"], period=c["period"], agent=c.get("agentId"),
                             new_seat=c.get("agentId") in new_seats,      # the seat is given to a new trader in the last round
                             exp=c.get("exp") or 0, value=(q["value"] if ok else np.nan), fv=fv[(c["round"], c["period"])], scale=scale, T=T,
                             action=q.get("action"), user_len=len(c.get("user") or "")))
        for t in p["trades"]:
            trades.append(dict(sid=sid, market=market, n_new=n_new, seed=p["seed"], round=t["round"], period=t["period"], price=t["price"],
                               fv=fv[(t["round"], t["period"])], scale=scale))
    d = pd.DataFrame(rows)
    d["d"] = d["value"] - d["fv"]
    d["k"] = d["T"] - d["period"] + 1                      # periods still to be paid, the current one included
    has = d["value"].notna()
    d["exact"] = has & (d["d"].abs() <= 0.01 * d["scale"])
    d["far"] = has & (d["d"].abs() > 0.25 * d["scale"])
    # the current period left out of the count: one period's dividend below (falling), one period's cost above (rising)
    d["next"] = has & np.where(d["market"] == "falling", (d["d"] + 5).abs() <= 1, (d["d"] - 5).abs() <= 1)
    # rising market: the remaining costs added to the buy-back price instead of subtracted (value = FV + 10k)
    d["added"] = has & (d["market"] == "rising") & ((d["d"] - 10 * d["k"]).abs() <= 1)
    return d, pd.DataFrame(trades), pd.DataFrame(sess)


def by_session_round(d, tr):
    out = []
    for (sid, rnd), g in d.groupby(["sid", "round"], sort=False):
        v = g[g["value"].notna()]
        per = v.groupby("period")["value"]
        t = tr[(tr["sid"] == sid) & (tr["round"] == rnd)] if len(tr) else tr
        out.append(dict(sid=sid, market=g["market"].iloc[0], n_new=g["n_new"].iloc[0], seed=g["seed"].iloc[0], source=g["source"].iloc[0], round=rnd,
                        answers=len(g), with_value=len(v), at_value=100 * v["exact"].mean(), far=100 * v["far"].mean(), next=100 * v["next"].mean(),
                        added=100 * v["added"].mean(), value_rd=100 * (v["d"] / v["scale"]).mean(),
                        all_ten_equal=100 * (per.nunique() == 1).mean(), spread=100 * (per.std(ddof=0) / g["scale"].iloc[0]).mean(),
                        buy=int((g["action"] == "BUY").sum()), sell=int((g["action"] == "SELL").sum()), hold=int((g["action"] == "HOLD").sum()),
                        trades=len(t), trade_price_rd=(100 * ((t["price"] - t["fv"]) / t["scale"]).mean() if len(t) else np.nan)))
    return pd.DataFrame(out)


def reading_a(d, R):
    """Round R of every mixed session: experienced against new."""
    out = []
    mixed = d[(d["round"] == R) & (d["n_new"] > 0) & (d["n_new"] < 10) & d["value"].notna()]
    for sid, g in mixed.groupby("sid", sort=False):
        e, n = g[g["exp"] > 0], g[g["exp"] == 0]
        row = dict(sid=sid, market=g["market"].iloc[0], n_new=g["n_new"].iloc[0], seed=g["seed"].iloc[0], source=g["source"].iloc[0],
                   answers_exp=len(e), answers_new=len(n))
        for k in ("exact", "next", "added", "far"):
            row[k + "_exp"], row[k + "_new"] = 100 * e[k].mean(), 100 * n[k].mean()
        row["gap"] = row["exact_exp"] - row["exact_new"]
        row["len_exp"], row["len_new"] = e["user_len"].mean(), n["user_len"].mean()
        # Added after the plan check: the same two groups of seats in the rounds before, when no trader
        # of the session is new. For a seed the seats that are replaced are nested across compositions,
        # so a difference that belongs to the seats (endowments, number in the request) shows here.
        early = d[(d["sid"] == sid) & (d["round"] < R) & d["value"].notna()]
        row["gap_same_seats_before"] = 100 * early[~early["new_seat"]]["exact"].mean() - 100 * early[early["new_seat"]]["exact"].mean()
        row["gap_net"] = row["gap"] - row["gap_same_seats_before"]
        out.append(row)
    a = pd.DataFrame(out).sort_values(["market", "n_new", "seed"]).reset_index(drop=True)
    verdict = {}
    for m, g in a.groupby("market"):
        lower, higher = int((g["gap"] <= -MARGIN).sum()), int((g["gap"] >= MARGIN).sum())
        v = "experience lowers accuracy" if lower >= NEEDED else ("experience raises accuracy" if higher >= NEEDED else "no difference shown")
        new = g[g["source"] == "e2"]          # without the pilot, which motivated the test
        verdict[m] = dict(sessions=len(g), lower_by_margin=lower, higher_by_margin=higher, reading=v,
                          sessions_without_pilot=len(new), lower_without_pilot=int((new["gap"] <= -MARGIN).sum()), higher_without_pilot=int((new["gap"] >= MARGIN).sum()),
                          lower_net_of_same_seats_before=int((g["gap_net"] <= -MARGIN).sum()), higher_net_of_same_seats_before=int((g["gap_net"] >= MARGIN).sum()),
                          largest_gap_same_seats_before=round(float(g["gap_same_seats_before"].abs().max()), 1))
    return a, verdict


def reading_b(sr, R):
    """Round R by composition (grid sessions only), with the yardstick from rounds 1 to R-1."""
    g = sr[sr["source"] == "e2"]
    comps = sorted(g["n_new"].unique())
    rows, verdict = [], {}
    for m, gm in g.groupby("market"):
        means = gm.groupby(["round", "n_new"])[OUTCOMES_B + EXTRA_B].mean()
        for c in comps:
            r = dict(market=m, row="%d new" % c)
            for x in OUTCOMES_B + EXTRA_B:
                r[x] = means.loc[(R, c), x]
                vals = gm[(gm["round"] == R) & (gm["n_new"] == c)].sort_values("seed")[x].tolist()
                r[x + "_by_session"] = " / ".join("n.t." if pd.isna(v) else "%.1f" % v for v in vals)
            rows.append(r)
        yard = dict(market=m, row="yardstick")
        yard2 = dict(market=m, row="yardstick_seeds")
        verdict[m] = {}
        for x in OUTCOMES_B + EXTRA_B:
            # the plan's yardstick: two compositions' two-session means in the rounds before the last
            diffs = [abs(means.loc[(r_, a), x] - means.loc[(r_, b), x]) for r_ in range(1, R) for a, b in itertools.combinations(comps, 2)]
            diffs = [v for v in diffs if not pd.isna(v)]
            yard[x] = max(diffs) if diffs else np.nan
            # Added after the plan check. In the last round the cells of a seed differ also in the draws
            # of dividends or costs and in the order of the traders (the replacement step takes draws
            # from the engine's one random stream), which the rounds before do not show. The two
            # sessions of one composition differ in the same things, so the largest difference between
            # them in the last round is a second yardstick.
            sd = []
            for c in comps:
                vals = gm[(gm["round"] == R) & (gm["n_new"] == c)][x].dropna().tolist()
                if len(vals) == 2:
                    sd.append(abs(vals[0] - vals[1]))
            yard2[x] = max(sd) if sd else np.nan
            seq = [means.loc[(R, c), x] for c in comps]
            ordered = all(not pd.isna(v) for v in seq) and (all(seq[i] <= seq[i + 1] for i in range(len(seq) - 1)) or all(seq[i] >= seq[i + 1] for i in range(len(seq) - 1)))
            strictly = ordered and len(set(round(float(v), 6) for v in seq)) == len(seq)
            gap = seq[-1] - seq[0]              # all new minus all experienced
            passes = (not pd.isna(gap)) and (not pd.isna(yard[x])) and abs(gap) > yard[x]
            passes2 = passes and (not pd.isna(yard2[x])) and abs(gap) > yard2[x]
            verdict[m][x] = dict(means=[None if pd.isna(v) else round(float(v), 2) for v in seq], ordered=bool(ordered), strictly_ordered=bool(strictly),
                                 gap_all_new_minus_all_experienced=None if pd.isna(gap) else round(float(gap), 2),
                                 yardstick=None if pd.isna(yard[x]) else round(float(yard[x]), 2),
                                 yardstick_seeds=None if pd.isna(yard2[x]) else round(float(yard2[x]), 2),
                                 reading_as_planned="moves with composition" if (ordered and passes) else "not shown",
                                 reading="moves with composition" if (strictly and passes2) else "not shown")
        rows.append(yard)
        rows.append(yard2)
    return pd.DataFrame(rows), verdict


def num(v, nd=1):
    if v is None or pd.isna(v):
        return "n.t."
    s = ("%." + str(nd) + "f") % v
    if float(s) == 0:
        s = s.lstrip("-")
    return s.replace("-", "$-$")


TEXT = {
    "en": dict(
        caption=r"Experience with the value withheld: traders who are shown earlier rounds against new ones, and the last round by composition",
        panel_a=r"Panel A. Round 4 of the sessions with both kinds of trader: share of stated values, per cent",
        head_a1=r"Market & New traders, seed & \multicolumn{4}{c}{At the value} & \multicolumn{2}{c}{One period off} & \multicolumn{2}{c}{Far from the value} \\",
        head_a2=r" & & experienced & new & difference & same seats, & experienced & new & experienced & new \\",
        head_a3=r" & & & & & rounds 1--3 & & & & \\",
        row_a="%d, seed %d",
        panel_b=r"Panel B. Round 4 by the number of new traders: mean of two sessions (the two sessions)",
        head_b1=r"Market & New traders & \multicolumn{2}{c}{Periods in which} & \multicolumn{2}{c}{Trades} & \multicolumn{2}{c}{Trade price less value,} & \multicolumn{2}{c}{At the value, \%} \\",
        head_b2=r" & of ten & \multicolumn{2}{c}{all ten agree, \%} & \multicolumn{2}{c}{} & \multicolumn{2}{c}{\% of mean value} & \multicolumn{2}{c}{} \\",
        yard1=r"\emph{largest gap, rounds 1--3}", yard2=r"\emph{largest gap between seeds}",
        market=dict(falling="Falling", rising="Rising"), nt="n.t.",
        note=r"\item Sessions of \texttt{deepseek-flash} in which the traders are given the rules of the asset and the definition of its fundamental value and not the numbers; ten traders, four rounds of twenty periods; 0, 3, 7 or 10 of the ten traders of round 4 are new and the others are shown their earlier rounds; seeds 1 and 2 (grid \texttt{e2\_experience\_composition}, 16 sessions, 12,800 requests). \tnote{a} The pilot session of Section~\ref{sec:hetero} (five new traders, seed 1). ``At the value'': within one per cent of the mean fundamental value of a round. ``Same seats, rounds 1--3'': the same difference between the two groups of seats in the rounds in which no trader of the session is new. ``One period off'': the stated value is the fundamental value of the next period, within a cent (the current period is left out of the count). ``Far'': more than 25 per cent of the mean value away. Panel B: ``n.t.'' is a session without a trade in round 4. The two rows in italics are yardsticks for chance. The first was written into the plan before the run: rounds 1 to 3 have the same design whatever the composition of round 4, so the largest difference between the means of two compositions in those rounds (six pairs, three rounds) is what two sessions per composition give when nothing differs but the model's draws. The second was added after a check of the plan and before the run: in round 4 the sessions of a seed differ also in the draws of dividends or costs, and the largest difference between the two sessions of one composition in round 4 covers that."),
    "zh": dict(
        caption=r"不给价值数字时的经验：能看到此前各轮的交易者与新交易者的比较，以及按构成划分的最后一轮",
        panel_a=r"A栏：两类交易者同场的场次的第4轮，所报价值的比例（\%）",
        head_a1=r"市场 & 新交易者人数，随机种子 & \multicolumn{4}{c}{等于基本价值} & \multicolumn{2}{c}{差一期} & \multicolumn{2}{c}{远离基本价值} \\",
        head_a2=r" & & 有经验 & 新 & 差 & 同样席位， & 有经验 & 新 & 有经验 & 新 \\",
        head_a3=r" & & & & & 第1至3轮 & & & & \\",
        row_a="%d人，种子%d",
        panel_b=r"B栏：按新交易者人数划分的第4轮，两场的均值（括号内为两场各自的数值）",
        head_b1=r"市场 & 十人中的 & \multicolumn{2}{c}{十人全同的} & \multicolumn{2}{c}{成交笔数} & \multicolumn{2}{c}{成交价减基本价值，} & \multicolumn{2}{c}{等于基本价值，\%} \\",
        head_b2=r" & 新交易者人数 & \multicolumn{2}{c}{期数占比，\%} & \multicolumn{2}{c}{} & \multicolumn{2}{c}{占平均价值的\%} & \multicolumn{2}{c}{} \\",
        yard1=r"\emph{第1至3轮的最大差距}", yard2=r"\emph{两个随机种子之间的最大差距}",
        market=dict(falling="下跌", rising="上涨"), nt="无成交",
        note=r"\item \texttt{deepseek-flash}的场次，交易者得到资产的规则和基本价值的定义，没有得到基本价值的数字；十名交易者，四轮，每轮二十期；第4轮的十名交易者中有0、3、7或10名是新交易者，其余交易者能看到自己此前各轮的记录；随机种子为1和2（网格\texttt{e2\_experience\_composition}，16场，12,800个请求）。\tnote{a} 第~\ref{sec:hetero}~节的试点场次（五名新交易者，随机种子1）。“等于基本价值”：与基本价值相差不超过一轮平均基本价值的1\%。“同样席位，第1至3轮”：在场内没有新交易者的各轮中，同样两组席位之间的同一差值。“差一期”：所报价值在一美分以内等于下一期的基本价值（计算时漏掉了当期）。“远离”：与基本价值相差超过平均价值的25\%。B栏：“无成交”指第4轮没有成交的场次。两个斜体行是衡量偶然波动的标尺。第一个在运行之前写进了计划：不论第4轮的构成如何，第1至3轮的设计都相同，所以这几轮中两种构成的均值之间的最大差距（六对，三轮），就是除模型的抽样之外别无不同时每种构成两场所给出的差距。第二个是在计划经过审查之后、运行之前加上的：在第4轮，同一随机种子的各场在股息或成本的抽取上也不同，同一构成的两场在第4轮的最大差距涵盖了这一点。"),
}


def tex(a, b, path, lang="en"):
    X = TEXT[lang]
    fix = (lambda t: t.replace("n.t.", X["nt"]))
    L = [r"\begin{table}[H]", r"\centering",
         r"\caption{" + X["caption"] + r"}\label{tab:e2}",
         r"\fitwidth{%", r"\begin{threeparttable}", r"\footnotesize",
         r"\begin{tabular}{@{}llrrrrrrrr@{}}", r"\toprule",
         r"\multicolumn{10}{@{}l}{\emph{" + X["panel_a"] + r"}} \\",
         X["head_a1"], X["head_a2"], X["head_a3"], r"\midrule"]
    for m in ("falling", "rising"):
        g = a[a["market"] == m]
        for i, (_, r) in enumerate(g.iterrows()):
            L.append("%s & %s%s & %s & %s & %s & %s & %s & %s & %s & %s \\\\" % (
                X["market"][m] if i == 0 else "", X["row_a"] % (r["n_new"], r["seed"]), r"\tnote{a}" if r["source"] == "e1" else "",
                num(r["exact_exp"]), num(r["exact_new"]), num(r["gap"]), num(r["gap_same_seats_before"]), num(r["next_exp"]), num(r["next_new"]), num(r["far_exp"]), num(r["far_new"])))
        if m == "falling":
            L.append(r"\addlinespace")
    L += [r"\midrule",
          r"\multicolumn{10}{@{}l}{\emph{" + X["panel_b"] + r"}} \\",
          X["head_b1"], X["head_b2"], r"\midrule"]
    for m in ("falling", "rising"):
        g = b[b["market"] == m]
        for i, (_, r) in enumerate(g.iterrows()):
            if r["row"] in ("yardstick", "yardstick_seeds"):
                name = X["yard1"] if r["row"] == "yardstick" else X["yard2"]
                L.append(fix(r" & %s & %s & & %s & & %s & & %s & \\" % (name, num(r["all_ten_equal"]), num(r["trades"]), num(r["trade_price_rd"]), num(r["at_value"]))))
            else:
                L.append(fix("%s & %s & %s & (%s) & %s & (%s) & %s & (%s) & %s & (%s) \\\\" % (
                    X["market"][m] if i == 0 else "", r["row"].split()[0], num(r["all_ten_equal"]), r["all_ten_equal_by_session"].replace("-", "$-$"),
                    num(r["trades"]), r["trades_by_session"].replace(".0", ""), num(r["trade_price_rd"]), r["trade_price_rd_by_session"].replace("-", "$-$"),
                    num(r["at_value"]), r["at_value_by_session"])))
        if m == "falling":
            L.append(r"\addlinespace")
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize", X["note"],
          r"\end{tablenotes}", r"\end{threeparttable}%", "}", r"\end{table}"]
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(L) + "\n")


BLOCKS = [(1, 1, "1"), (2, 5, "2--5"), (6, 10, "6--10"), (11, 15, "11--15"), (16, 20, "16--20")]

PROFILE_TEXT = {
    "en": dict(
        caption=r"The value withheld: share of stated values at the fundamental value by round and period, per cent",
        head1=r" & & \multicolumn{5}{c}{Seed 1 (five sessions), periods} & \multicolumn{5}{c}{Seed 2 (four sessions), periods} \\",
        head2="Market & Round & " + " & ".join(b[2] for b in BLOCKS) + " & " + " & ".join(b[2] for b in BLOCKS) + r" \\",
        market=dict(falling="Falling", rising="Rising"), exp="4, shown earlier rounds", new="4, new traders",
        note=r"\item The 16 sessions of Table~\ref{tab:e2} and the two pilot sessions; 200 requests per round and session. Rounds 1 to 3 have the same design and the same draws in every session of a seed, and the two seeds have different draws. In round 1 no trader is shown earlier rounds, in rounds 2 and 3 every trader is, and round 4 is given in two rows, by whether the trader is, each over the sessions that have such traders. A description made after the sessions were run; it is not one of the readings fixed in the plan."),
    "zh": dict(
        caption=r"不给价值数字：按轮和期划分的等于基本价值的所报价值比例（\%）",
        head1=r" & & \multicolumn{5}{c}{随机种子1（五场），期} & \multicolumn{5}{c}{随机种子2（四场），期} \\",
        head2="市场 & 轮 & " + " & ".join(b[2] for b in BLOCKS) + " & " + " & ".join(b[2] for b in BLOCKS) + r" \\",
        market=dict(falling="下跌", rising="上涨"), exp="4，能看到此前各轮", new="4，新交易者",
        note=r"\item 表~\ref{tab:e2}的16场和两场试点；每场每轮200个请求。同一随机种子的各场在第1至3轮设计相同、抽取相同，两个随机种子的抽取不同。第1轮没有交易者能看到此前各轮，第2轮和第3轮所有交易者都能看到；第4轮按交易者能否看到此前各轮分成两行，各自对有这类交易者的场次计算。这是场次运行之后所做的描述，不属于计划中事先确定的解读。"),
}


def round_profile(d, R):
    rows = []
    for (m, seed), g in d[d["value"].notna()].groupby(["market", "seed"]):
        def line(sub, label):
            r = dict(market=m, seed=seed, row=label, answers=len(sub), sessions=sub["sid"].nunique())
            for lo, hi, name in BLOCKS:
                x = sub[(sub["period"] >= lo) & (sub["period"] <= hi)]
                r[name] = 100 * x["exact"].mean() if len(x) else np.nan
            r["all"] = 100 * sub["exact"].mean() if len(sub) else np.nan
            return r
        for rnd in range(1, R):
            rows.append(line(g[g["round"] == rnd], str(rnd)))
        last = g[g["round"] == R]
        rows.append(line(last[last["exp"] > 0], "exp"))
        rows.append(line(last[last["exp"] == 0], "new"))
    return pd.DataFrame(rows)


def tex_profile(prof, path, lang="en"):
    X = PROFILE_TEXT[lang]
    L = [r"\begin{table}[H]", r"\centering", r"\caption{" + X["caption"] + r"}\label{tab:e2round}",
         r"\fitwidth{%", r"\begin{threeparttable}", r"\footnotesize", r"\begin{tabular}{@{}ll" + "r" * 10 + r"@{}}", r"\toprule",
         X["head1"], r"\cmidrule(lr){3-7}\cmidrule(l){8-12}", X["head2"], r"\midrule"]
    labels = [str(i) for i in range(1, 4)] + ["exp", "new"]
    for m in ("falling", "rising"):
        for i, lab in enumerate(labels):
            cells = []
            for seed in (1, 2):
                r = prof[(prof["market"] == m) & (prof["seed"] == seed) & (prof["row"] == lab)].iloc[0]
                cells += ["%.0f" % r[b[2]] for b in BLOCKS]
            name = X["exp"] if lab == "exp" else (X["new"] if lab == "new" else lab)
            L.append("%s & %s & %s \\\\" % (X["market"][m] if i == 0 else "", name, " & ".join(cells)))
        if m == "falling":
            L.append(r"\addlinespace")
    L += [r"\bottomrule", r"\end{tabular}", r"\begin{tablenotes}\footnotesize", X["note"], r"\end{tablenotes}", r"\end{threeparttable}%", "}", r"\end{table}"]
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(L) + "\n")


def main():
    e2_dir, e1_dir, out_dir = sys.argv[1:4]
    tex_dir = sys.argv[4] if len(sys.argv) > 4 else None
    d2, t2, s2 = load(e2_dir, "e2")
    d1, t1, s1 = load(e1_dir, "e1")
    d, tr, sess = pd.concat([d2, d1], ignore_index=True), pd.concat([t2, t1], ignore_index=True), pd.concat([s2, s1], ignore_index=True)
    R = int(d["round"].max())
    pd.set_option("display.width", 260)
    pd.set_option("display.max_columns", 40)

    print("sessions: %d of the grid, %d of the pilot; requests %d" % (len(s2), len(s1), len(d)))
    print(sess[["market", "n_new", "intended_new", "seed", "source", "requests", "model"]].sort_values(["market", "n_new", "seed"]).to_string(index=False))
    bad = sess[sess["n_new"] != sess["intended_new"]]
    print("sessions whose number of new traders in round %d differs from the intended one: %d" % (R, len(bad)))
    early_new = d[(d["round"] > 1) & (d["round"] < R) & (d["exp"] == 0)]
    print("requests of rounds 2 to %d from a trader without experience: %d" % (R - 1, len(early_new)))
    print("answers without a readable value: %d of %d; without an action: %d" % (int(d["value"].isna().sum()), len(d), int((~d["action"].isin(["BUY", "SELL", "HOLD"])).sum())))

    sr = by_session_round(d, tr)
    sr.to_csv(os.path.join(out_dir, "e2_session_round.csv"), index=False, float_format="%.4g")
    print("\nby session and round")
    print(sr.drop(columns=["sid"]).sort_values(["market", "n_new", "seed", "round"]).round(1).to_string(index=False))

    a, va = reading_a(d, R)
    a.to_csv(os.path.join(out_dir, "e2_reading_a.csv"), index=False, float_format="%.4g")
    print("\n(a) round %d of the mixed sessions: experienced against new (per cent of stated values)" % R)
    print(a.drop(columns=["sid"]).round(1).to_string(index=False))
    for m, v in va.items():
        print("   %s: %d mixed sessions; experienced lower by %g points or more in %d, higher in %d  ->  %s" % (m, v["sessions"], MARGIN, v["lower_by_margin"], v["higher_by_margin"], v["reading"]))
        print("      without the pilot: lower in %d of %d, higher in %d; net of the same seats in the rounds before: lower in %d of %d, higher in %d; largest difference of the same seats before: %.1f points"
              % (v["lower_without_pilot"], v["sessions_without_pilot"], v["higher_without_pilot"], v["lower_net_of_same_seats_before"], v["sessions"], v["higher_net_of_same_seats_before"], v["largest_gap_same_seats_before"]))

    b, vb = reading_b(sr, R)
    b.to_csv(os.path.join(out_dir, "e2_reading_b.csv"), index=False, float_format="%.4g")
    print("\n(b) round %d by composition (means of two sessions), and the yardstick from rounds 1 to %d" % (R, R - 1))
    print(b.round(1).to_string(index=False))
    for m, v in vb.items():
        for x, r in v.items():
            print("   %s, %s: means by number new %s; ordered %s (strictly %s); all new minus all experienced %s; yardstick of rounds before %s, of seeds %s  ->  as planned: %s; with both yardsticks: %s%s"
                  % (m, x, r["means"], r["ordered"], r["strictly_ordered"], r["gap_all_new_minus_all_experienced"], r["yardstick"], r["yardstick_seeds"], r["reading_as_planned"], r["reading"],
                     "" if x in OUTCOMES_B else "  (not an outcome of the plan)"))
    with open(os.path.join(out_dir, "e2_readings.json"), "w", encoding="utf-8") as f:
        json.dump(dict(margin_points=MARGIN, sessions_needed=NEEDED, a=va, b=vb), f, indent=1)

    # description beside the readings: the same trader groups in rounds 1 to 3 (no one is new after round 1), and the errors by round
    print("\nshare at the value by round and composition (means of the sessions of a cell)")
    print(sr[sr["source"] == "e2"].pivot_table(index=["market", "n_new"], columns="round", values="at_value").round(1).to_string())
    pooled = d[(d["round"] == R) & d["value"].notna() & (d["n_new"] > 0) & (d["n_new"] < 10)]
    print("\nround %d of the mixed sessions pooled, by market and group" % R)
    print(pooled.groupby(["market", pooled["exp"] > 0]).agg(answers=("d", "size"), at_value=("exact", lambda x: 100 * x.mean()), one_period_off=("next", lambda x: 100 * x.mean()),
                                                         costs_added=("added", lambda x: 100 * x.mean()), far=("far", lambda x: 100 * x.mean()), request_length=("user_len", "mean")).round(1).to_string())
    prof = round_profile(d, R)
    prof.to_csv(os.path.join(out_dir, "e2_round_profile.csv"), index=False, float_format="%.4g")
    print("\nshare at the value by seed, round and block of periods (a description added after the run)")
    print(prof.round(1).to_string(index=False))
    by_exp = d[d["value"].notna()].groupby(["market", "round", "exp"]).agg(answers=("exact", "size"), at_value=("exact", lambda x: 100 * x.mean()),
                                                                          one_period_off=("next", lambda x: 100 * x.mean()), far=("far", lambda x: 100 * x.mean()))
    by_exp.to_csv(os.path.join(out_dir, "e2_by_round_and_experience.csv"), float_format="%.4g")
    print("\nby market, round and number of earlier rounds shown (all sessions pooled)")
    print(by_exp.round(1).to_string())
    if tex_dir:
        tex_profile(prof, os.path.join(tex_dir, "tab_e2round.tex"))
    if len(sys.argv) > 5:
        tex_profile(prof, os.path.join(sys.argv[5], "tab_e2round.tex"), lang="zh")
    if tex_dir:
        tex(a, b, os.path.join(tex_dir, "tab_e2.tex"))
        print("\nwrote", os.path.join(tex_dir, "tab_e2.tex"))
    if len(sys.argv) > 5:
        tex(a, b, os.path.join(sys.argv[5], "tab_e2.tex"), lang="zh")
        print("wrote", os.path.join(sys.argv[5], "tab_e2.tex"))


if __name__ == "__main__":
    main()
