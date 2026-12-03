'use strict';
/* =====================================================================
   batch_markets.js — formula-defined traders (Plan I) on the three
   payoff-consistent markets of free_markets.js.

     node batch_markets.js --out <dir> [--from 1 --to 200]
                           [--variants cashlow,cashvlow,inv30 --name m2_markets]

   The same baseline as every other cell (ten traders, four rounds, half
   replaced before round 4). Writes m1_markets_rounds.csv and
   m1_markets_periods.csv. The falling market is the platform's Linear
   Declining asset, so its rows equal those of the cell LD-LD__base of
   grid G1 (a check that the override changes nothing else).

   --variants runs the three markets under other endowments (the fields
   are those of run_session.js, as in grid G5) and writes
   <name>_rounds.csv and <name>_periods.csv:
     base       800 to 1,200 cents and 2 to 4 shares per trader (default)
     cashlow    100 to 300 cents
     cashvlow   30 to 90 cents
     inv30      30 shares
   Purpose (fixed on 3 December 2026, before the run): how the part of
   mispricing that does not change sign with the direction of the value,
   W = (RD falling + RD rising) / 2, and its excess over the flat market
   move with cash and with shares, in rounds of equal experience and in
   the mixed round. Every variant that is run is reported.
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
const VARIANTS = {
  base:     {},
  cashlow:  { cashMin: 100, cashMax: 300 },
  cashvlow: { cashMin: 30, cashMax: 90 },
  inv30:    { invMin: 30, invMax: 30 },
};
const variants = arg('--variants', 'base').split(',');
for (const v of variants) if (!VARIANTS[v]) throw new Error('unknown variant ' + v);
const name = arg('--name', 'm1_markets');
fs.mkdirSync(out, { recursive: true });

const P = getPlatform();
const ld = P.g.getAssetType('linearDeclining');
const rounds = [], periods = [];
const t0 = Date.now();
for (const variant of variants) {
  for (const kind of MARKETS) {
    const mk = makeMarket(kind, ld);
    for (let seed = from; seed <= to; seed++) {
      const res = runSession(Object.assign({ seed, preAsset: 'linearDeclining', lean: true }, VARIANTS[variant]), { platform: P, assetOverride: () => mk.asset });
      const head = variant === 'base' ? { cell: `${kind}__planI`, market: kind, seed } : { cell: `${kind}__planI_${variant}`, market: kind, variant, seed };
      for (const r of res.rounds) rounds.push(Object.assign({}, head, r));
      for (const r of res.periods) periods.push(Object.assign({}, head, r));
    }
    console.log(`${variant} ${kind}: ${to - from + 1} sessions, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}
writeCsv(path.join(out, name + '_rounds.csv'), rounds);
writeCsv(path.join(out, name + '_periods.csv'), periods);
console.log('wrote', path.join(out, name + '_rounds.csv'));
