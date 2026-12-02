'use strict';
/* Prints facts used in MODEL_NOTES.md, computed with the original code:
 *  1. the 36-pair transfer weight |corr| (main.js _sessionAssetCorr, ui-independent)
 *  2. each asset's reference FV path, the agent's model value FV~, and the
 *     undiscounted expected sum of in-round dividends still to be paid
 *  3. the experience schedule (alpha, sigma, omega) by rounds played k
 *  4. replacement counts round(srr * N) for the paper's rows
 *  5. the default risk sequence for N = 10 and N = 100
 *  6. price-history coverage at the baseline (from results/smoke_rounds.csv)
 * Usage: node model_facts.js > validation/model_facts.txt */
const fs = require('fs');
const path = require('path');
const { loadPlatform, sessionAssetCorr, APP_DEFAULTS } = require('./engine_loader');
const P = loadPlatform();
const g = P.g;
const ids = g.ASSET_TYPES.map(a => a.id);
const config = Object.assign({}, APP_DEFAULTS.config);
const T = config.periods;

console.log('# 1. transfer weight |corr| = sessionAssetCorrAbs (rows: pre asset, columns: post asset); signed r in brackets');
console.log(['pre \\ post', ...ids].join('\t'));
for (const a of ids) {
  console.log([a, ...ids.map(b => {
    const c = sessionAssetCorr(P, a, b, config);
    return `${c.abs.toFixed(4)} [${Number.isFinite(c.signed) ? c.signed.toFixed(4) : 'NaN'}]`;
  })].join('\t'));
}

console.log('\n# 2. per asset: t, reference FV_t (deterministic or expected path), model value FV~_t, E[sum of dividends t..T]');
for (const a of g.ASSET_TYPES) {
  const exp = g.expectedAssetFvPath(a, config);
  const st = a.init(config);
  const rows = [];
  for (const t of [1, 2, 5, 10, 11, 15, 20]) {
    const fv = exp[t - 1];
    const model = a.modelBasedFV(t, st, config);
    let eDiv = null;
    if (a.id === 'linearDeclining' || a.id === 'constantPerpetual') eDiv = 5 * (T - t + 1);
    else if (a.id === 'linearGrowth') { eDiv = 0; for (let s = t; s <= T; s++) eDiv += 2 + 0.3 * s; }
    else if (a.id === 'cyclicalSine') { eDiv = 0; for (let s = t; s <= T; s++) eDiv += 5 + 2 * Math.sin((2 * Math.PI / 10) * (s - 1)); }
    rows.push(`t=${t}: FV=${fv.toFixed(2)} FV~=${model.toFixed(2)} Ediv=${eDiv == null ? 'path-dependent' : eDiv.toFixed(2)}`);
  }
  console.log(`${a.id}: ` + rows.join(' | '));
}

console.log('\n# 3. experience schedule at the site defaults (alpha0=1, gammaAlpha=0.15, sigma0=5, gammaSigma=0.3, omega0=0.6)');
for (let k = 0; k <= 7; k++) {
  const f = g.experienceFactors(k);
  console.log(`k=${k}: alpha=${f.alpha.toFixed(4)} sigma=${f.sigma.toFixed(4)} omega=${f.omega.toFixed(4)}`);
}
const save = Object.assign({}, g.ExperienceConfig);
g.ExperienceConfig.omega0 = 0.9;
console.log('omega0 = 0.9 row: ' + [0, 1, 2, 3, 4].map(k => `k=${k} omega=${g.experienceFactors(k).omega.toFixed(2)}`).join(', '));
Object.assign(g.ExperienceConfig, save);

console.log('\n# 4. agents replaced at the boundary = round(srr * N) (main.js _rateToTreatment)');
for (const N of [10, 100]) {
  console.log(`N=${N}: ` + [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map(s => `${Math.round(s * 100)}%->${P.fromMain._rateToTreatment.call({ TOTAL_N: N }, s)}`).join(' '));
}

console.log('\n# 5. default risk-preference sequence by agent id (distributeRiskPrefs, riskMix 33/34/33)');
for (const N of [10, 100]) {
  const seq = g.distributeRiskPrefs(N, APP_DEFAULTS.riskMix);
  const cnt = seq.reduce((o, x) => { o[x] = (o[x] || 0) + 1; return o; }, {});
  console.log(`N=${N}: ${JSON.stringify(cnt)}; ids 1..${N} in order: ${N <= 10 ? seq.join(',') : '(averse first, then neutral, then loving)'}`);
}

const smoke = path.resolve(__dirname, '..', 'results', 'smoke_rounds.csv');
if (fs.existsSync(smoke)) {
  const lines = fs.readFileSync(smoke, 'utf8').split('\n').filter(Boolean);
  const head = lines[0].split(',');
  const ix = k => head.indexOf(k);
  let ent = 0, unp = 0, zeroTradeP = 0, periods = 0, stale = 0, priced = 0;
  for (const l of lines.slice(1)) {
    const v = l.split(',');
    ent += +v[ix('nEntries')]; unp += +v[ix('nUnpriced')];
    zeroTradeP += +v[ix('nPeriodsNoTrade')]; periods += +v[ix('nPeriodsWithTrades')] + +v[ix('nPeriodsNoTrade')];
    priced += +v[ix('nPriced')]; stale += Math.round(+v[ix('staleShare')] * +v[ix('nPriced')]);
  }
  console.log('\n# 6. baseline coverage, results/smoke_rounds.csv (6 assets x 20 seeds x 4 rounds)');
  console.log(`price-history entries ${ent}, without a price ${unp} (${(unp / ent * 100).toFixed(3)}%); ` +
    `periods without a trade ${zeroTradeP} of ${periods}; stale priced entries ${stale} of ${priced} (${(stale / priced * 100).toFixed(4)}%)`);
}
