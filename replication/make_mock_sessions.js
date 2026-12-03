'use strict';
/* Planted-truth sessions for the analysis of grid d12_free_deepseek (no network, no cost).

     node make_mock_sessions.js <out_dir> [--seeds 3]

   Mock traders with a known rule are run through the real runner, in the baseline arm and in the
   consensus arm, and written in the layout of batch_llm.js, one folder per rule:

     atvalue        every trader states the fundamental value
     blind_double   one answer in ten counts the remaining payments twice; nobody reads the consensus line
     lean40         as blind_double, and every trader puts weight 0.4 on the number of the consensus line
                    when one is shown
     lagtable       every trader states the value of the period before, read from the table

   analysis/tables_deepseek.py --grid <rule> must then find a weight net of the placebo of about 0 for
   blind_double, about 0.4 for lean40, and no defined weight where every trader is shown the same number. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { runSessionLLM } = require('./run_session_llm');

const h = (s) => crypto.createHash('sha256').update(s).digest().readUInt32BE(0) / 4294967296;
const strip = (user) => user.replace(/\n- (Average of the values|No average is available)[^\n]*/, '');
const fvOf = (user) => parseFloat((user.match(/Fundamental value in this period: (\d+)/) || [0, '50'])[1]);
const periodOf = (user) => +(user.match(/period (\d+) of (\d+)\./) || [0, 1])[1];
const tableOf = (user) => { const m = user.match(/Fundamental value of a share in each period of this round: ([^\n]+)\./); const t = {}; if (m) for (const part of m[1].split(', ')) { const q = part.match(/p(\d+) (-?\d+)/); if (q) t[+q[1]] = +q[2]; } return t; };
const shownOf = (user) => { const m = user.match(/drawn at random, stated in period \d+: (-?\d+) cents\./); return m ? +m[1] : null; };
const answer = (value) => `Reason: mock.\nValue: ${Math.max(0, Math.round(value))}\nAction: HOLD\nPrice: 0`;

// own valuation: the value, or in one answer of ten the value with the remaining payments counted again
function own(user, market) {
  const base = strip(user), fv = fvOf(base), t = periodOf(base), tab = tableOf(base);
  const T = Object.keys(tab).length || 20, k = T - t + 1;
  if (h(base + 'dc') < 0.10) return market === 'falling' ? fv + 5 * k : market === 'rising' ? fv - 5 * k : fv;
  return fv;
}
const RULES = {
  atvalue: (market) => (system, user) => answer(fvOf(user)),
  blind_double: (market) => (system, user) => answer(own(user, market)),
  lean40: (market) => (system, user) => { const o = own(user, market), c = shownOf(user); return answer(c == null ? o : 0.6 * o + 0.4 * c); },
  lagtable: (market) => (system, user) => { const t = periodOf(user), tab = tableOf(user); return answer(t > 1 && tab[t - 1] != null ? tab[t - 1] : fvOf(user)); },
};

(async () => {
  const out = process.argv[2];
  if (!out) throw new Error('usage: node make_mock_sessions.js <out_dir> [--seeds 3]');
  const i = process.argv.indexOf('--seeds');
  const nSeeds = i > 0 ? +process.argv[i + 1] : 3;
  for (const rule of Object.keys(RULES)) {
    const sdir = path.join(out, rule, 'sessions');
    fs.mkdirSync(sdir, { recursive: true });
    for (const market of ['falling', 'flat', 'rising']) {
      for (const consensus of [false, true]) {
        const cell = `${market}__${consensus ? 'consensus' : 'free'}_mock`;
        for (let seed = 1; seed <= nSeeds; seed++) {
          const res = await runSessionLLM({ seed, preAsset: 'linearDeclining' }, { plan: 'III', arm: 'free', model: 'mock', market, consensus, mock: RULES[rule](market) });
          const payload = { cell, seed, experimentId: 'mock:' + rule, config: res.config, meta: res.meta, rounds: res.rounds, periods: res.periods, trades: res.trades, system: res.system, calls: res.calls };
          fs.writeFileSync(path.join(sdir, `${cell}__s${String(seed).padStart(4, '0')}.json.gz`), zlib.gzipSync(JSON.stringify(payload)));
        }
      }
    }
    console.log('wrote', rule);
  }
})().catch((e) => { console.error(e); process.exit(1); });
