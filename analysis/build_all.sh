#!/usr/bin/env bash
# Rebuild every derived file of version 8 from the raw grid output.
#
#   bash analysis/build_all.sh <raw_dir> [<paper_dir>]
#
# <raw_dir> holds <grid>_rounds.csv and <grid>_periods.csv as written by replication/batch.js for the
# seven grids in grids/. Derived summaries go to results/, LaTeX tables to <paper_dir>/tables and figures
# to <paper_dir>/figures (default ../paper_v8). Uses the Anaconda Python without user site-packages.
# SKIP_SUMMARIES=1 reuses results/<grid>_summary.csv and _decomp.csv (the slow step) and rebuilds only
# the tables and figures.
set -euo pipefail
RAW="$1"
cd "$(dirname "$0")/.."
PAPER="${2:-../paper_v8}"
T="$PAPER/tables"; F="$PAPER/figures"
PY="python -s"
mkdir -p results "$T" "$F"

echo "== analytic predictions"
$PY analysis/analytic_prediction.py results/analytic_prediction.csv > /dev/null
$PY analysis/analytic_mixed.py results/analytic_mixed.csv > /dev/null
$PY analysis/make_tab_analytic.py results/analytic_prediction.csv "$T/tab_analytic.tex"

if [ "${SKIP_SUMMARIES:-0}" = "1" ]; then
  echo "== summaries and decompositions skipped (SKIP_SUMMARIES=1): using the files already in results/"
else
  echo "== summaries and decompositions"
  for pair in g1:g1_table1 g2:g2_table4 g3:g3_composition g4:g4_channels g4a:g4a_transfer_weight g4b:g4b_transfer_weight_own g5:g5_sensitivity; do
    s="${pair%%:*}"; g="${pair##*:}"
    $PY analysis/summarize.py "$RAW/${g}_rounds.csv" "results/${s}_summary.csv"
    $PY analysis/decompose.py "$RAW/${g}_rounds.csv" "$RAW/${g}_periods.csv" "results/${s}_decomp.csv"
  done
fi

echo "== tables"
$PY analysis/tables_baseline.py "$RAW/g1_table1_rounds.csv" results/g1_decomp.csv "$T" results/numbers_baseline.csv
$PY analysis/tables_g1.py "$RAW/g1_table1_rounds.csv" data/v7_tables.csv "$T" results/compare_v7_table1.csv
$PY analysis/tables_more.py llm "$RAW/g1_table1_rounds.csv" data/v7_tables.csv "$T" results
$PY analysis/tables_transfer.py "$RAW/g2_table4_rounds.csv" "$RAW/g4a_transfer_weight_rounds.csv" data/v7_tables.csv "$T" results "$RAW/g4b_transfer_weight_own_rounds.csv"
$PY analysis/tables_more.py composition "$RAW/g3_composition_rounds.csv" results/g3_decomp.csv "$T" results
$PY analysis/tables_more.py channels "$RAW/g4_channels_rounds.csv" results/g4_decomp.csv "$T" results
$PY analysis/tables_more.py stochastic results/g1_decomp.csv results/g4_decomp.csv "$RAW/g1_table1_rounds.csv" "$RAW/g4_channels_rounds.csv" "$T" results
$PY analysis/tables_g5.py "$RAW/g5_sensitivity_rounds.csv" results/g5_decomp.csv "$RAW/g1_table1_rounds.csv" results/g1_decomp.csv \
    "$RAW/g3_composition_rounds.csv" results/g3_decomp.csv "$T" results
$PY analysis/dlm_compare.py "$RAW/g5_sensitivity_periods.csv" "$RAW/g5_sensitivity_rounds.csv" results/dlm_compare.csv "$T/tab_dlm.tex"
$PY analysis/tables_contrasts.py "$RAW/g1_table1_rounds.csv" results/g1_decomp.csv "$RAW/g2_table4_rounds.csv" "$RAW/g3_composition_rounds.csv" results/g5_decomp.csv "$T" results
$PY analysis/count_designs.py "$RAW" results/design_count.csv g1_table1 g2_table4 g3_composition g4_channels g4a_transfer_weight g4b_transfer_weight_own g5_sensitivity

# Optional: the same grids run on the engine files of commit 3b0e57d (20 April 2026), for the check of
# the appendix. ENGINE_APR20_DIR=<dir with g1_table1_rounds.csv and g2_table4_rounds.csv from that engine>
if [ -n "${ENGINE_APR20_DIR:-}" ]; then
  $PY analysis/compare_engines.py "$ENGINE_APR20_DIR" "$RAW" results/engine_check.csv g1_table1 g2_table4
fi

# Optional: the sessions with language-model traders and their benchmarks (Section 7 of the paper).
# LLM_DIR=<dir with l0_menu_random/, l0m_menu_matched/, l1_coded/, l2_free_*/ and m1_markets/ as written by
# replication/batch_llm.js and replication/batch_markets.js>. Reading these files costs nothing; no model is called.
if [ -n "${LLM_DIR:-}" ]; then
  $PY analysis/tables_llm.py "$LLM_DIR" "$RAW/g1_table1_rounds.csv" "$T" results
fi

# Optional: the two analyses added to Section 8 on 3 December 2026. M_DIR=<dir with m1_markets_rounds.csv>
# (replication/batch_markets.js), M2_DIR=<dir with m2_markets_rounds.csv> (the same with --variants). The
# first script uses published numbers only.
if [ -n "${M_DIR:-}" ]; then
  $PY analysis/human_lag.py results/human_lag_stockl2015.csv > /dev/null
  $PY analysis/accounting_lw.py "$M_DIR/m1_markets_rounds.csv" ${M2_DIR:+"$M2_DIR/m2_markets_rounds.csv"} results/accounting_lw.csv > /dev/null
  $PY analysis/tables_accounting.py results/accounting_lw.csv results/human_lag_stockl2015.csv "$T"
fi

echo "== figures"
$PY analysis/figures.py paths "$RAW/g1_table1_periods.csv" "$RAW/g1_table1_rounds.csv" "$F"
$PY analysis/figures.py predsim results/g1_decomp.csv "$F"
$PY analysis/figures.py omega "$RAW/g4_channels_rounds.csv" results/analytic_prediction.csv "$F"
$PY analysis/figures.py composition "$RAW/g3_composition_rounds.csv" results/g3_decomp.csv "$F"
$PY analysis/figures.py transfer "$RAW/g2_table4_rounds.csv" "$RAW/g4a_transfer_weight_rounds.csv" "$F"
echo "== done"
