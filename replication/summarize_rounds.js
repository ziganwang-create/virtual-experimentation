'use strict';

/* Summarise a <grid>_rounds.csv written by batch.js:
 *   node summarize_rounds.js ../results/smoke_rounds.csv
 * Prints, by cell and round: number of sessions, mean and standard deviation
 * (n - 1) of signedPct x 100, mean absPct x 100, RD x 100, staleness share,
 * share of agent-ticks with negative inventory and with negative cash. */

const fs = require('fs');

function parseCsv(text) {
  const lines = text.split('\n').filter(l => l.length);
  const head = lines[0].split(',');
  return lines.slice(1).map((l) => {
    // batch.js never writes quoted fields for these columns
    const v = l.split(',');
    const o = {};
    head.forEach((h, i) => { o[h] = v[i]; });
    return o;
  });
}

const num = x => (x === '' || x == null ? null : Number(x));
function meanSd(xs) {
  const v = xs.filter(x => x != null);
  const n = v.length;
  if (!n) return { n: 0, mean: null, sd: null };
  const m = v.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / (n - 1)) : null;
  return { n, mean: m, sd };
}

const file = process.argv[2];
if (!file) { console.error('usage: node summarize_rounds.js <rounds.csv>'); process.exit(1); }
const rows = parseCsv(fs.readFileSync(file, 'utf8'));
const cells = [...new Set(rows.map(r => r.cell))];
const f = (x, d = 2) => (x == null ? 'NA' : x.toFixed(d));
console.log(['cell', 'round', 'n', 'signedPct_mean', 'signedPct_sd', 'absPct_mean', 'RD_mean', 'stale_mean',
  'negInvShare', 'negCashShare', 'sessionsWithNegInv', 'sessionsWithNegCash'].join('\t'));
let totNegInv = 0, totNegCash = 0, totAgentTicks = 0;
for (const c of cells) {
  const rc = rows.filter(r => r.cell === c);
  const rounds = [...new Set(rc.map(r => r.round))].sort((a, b) => a - b);
  for (const rd of rounds) {
    const rr = rc.filter(r => r.round === rd);
    const s = meanSd(rr.map(r => num(r.signedPct) * 100));
    const a = meanSd(rr.map(r => num(r.absPct) * 100));
    const RD = meanSd(rr.map(r => (num(r.RD) == null ? null : num(r.RD) * 100)));
    const st = meanSd(rr.map(r => num(r.staleShare)));
    const ni = rr.reduce((x, r) => x + num(r.negInvAgentTicks), 0);
    const nc = rr.reduce((x, r) => x + num(r.negCashAgentTicks), 0);
    const at = rr.reduce((x, r) => x + num(r.agentTicks), 0);
    totNegInv += ni; totNegCash += nc; totAgentTicks += at;
    const sNi = rr.filter(r => num(r.negInvAgentTicks) > 0).length;
    const sNc = rr.filter(r => num(r.negCashAgentTicks) > 0).length;
    console.log([c, rd, s.n, f(s.mean), f(s.sd), f(a.mean), f(RD.mean), f(st.mean, 3),
      (ni / at).toExponential(2), (nc / at).toExponential(2), sNi, sNc].join('\t'));
  }
}
console.log(`ALL\tnegInv agent-ticks ${totNegInv} / ${totAgentTicks} = ${(totNegInv / totAgentTicks).toExponential(3)}; ` +
  `negCash agent-ticks ${totNegCash} / ${totAgentTicks} = ${(totNegCash / totAgentTicks).toExponential(3)}`);
