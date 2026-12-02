'use strict';
/* =====================================================================
   batch_markets.js — formula-defined traders (Plan I) on the three
   payoff-consistent markets of free_markets.js.

     node batch_markets.js --out <dir> [--from 1 --to 200]

   The same baseline as every other cell (ten traders, four rounds, half
   replaced before round 4). Writes m1_markets_rounds.csv and
   m1_markets_periods.csv. The falling market is the platform's Linear
   Declining asset, so its rows equal those of the cell LD-LD__base of
   grid G1 (a check that the override changes nothing else).
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const { runSession, getPlatform } = require('./run_session');
const { makeMarket, MARKETS } = require('./free_markets');

function csvCell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const s = String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function writeCsv(file, rows) {
  const cols = Object.keys(rows[0]);
  fs.writeFileSync(file, [cols.join(',')].concat(rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))).join('\n') + '\n');
}

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const out = arg('--out', null);
if (!out) throw new Error('usage: node batch_markets.js --out <dir> [--from 1 --to 200]');
const from = +arg('--from', 1), to = +arg('--to', 200);
fs.mkdirSync(out, { recursive: true });

const P = getPlatform();
const ld = P.g.getAssetType('linearDeclining');
const rounds = [], periods = [];
const t0 = Date.now();
for (const kind of MARKETS) {
  const mk = makeMarket(kind, ld);
  for (let seed = from; seed <= to; seed++) {
    const res = runSession({ seed, preAsset: 'linearDeclining', lean: true }, { platform: P, assetOverride: () => mk.asset });
    const head = { cell: `${kind}__planI`, market: kind, seed };
    for (const r of res.rounds) rounds.push(Object.assign({}, head, r));
    for (const r of res.periods) periods.push(Object.assign({}, head, r));
  }
  console.log(`${kind}: ${to - from + 1} sessions, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
writeCsv(path.join(out, 'm1_markets_rounds.csv'), rounds);
writeCsv(path.join(out, 'm1_markets_periods.csv'), periods);
console.log('wrote', path.join(out, 'm1_markets_rounds.csv'));
