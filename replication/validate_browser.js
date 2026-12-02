'use strict';

/* =====================================================================
   validate_browser.js — acceptance test: the headless runner against
   the real page, same seed, same settings.

   The page (platform/index.html, opened from disk) is driven in headless
   Edge (or Chrome) through puppeteer-core, which uses the installed
   browser and downloads nothing. Every network request that is not a
   local file is aborted (KaTeX CDN, cloud.umami.is analytics, anything
   else) and logged.

   Settings are put on the page's own App object, then the page's own
   10-session batch is started with App.start(), the path a user's click
   on Start takes (main.js:2134 → _runBatchSession main.js:2184). Seeds
   are forced by replacing App._rollSeed (main.js:1962), the only place
   the page draws a seed; reset() calls it once at the start of each
   batch session (main.js:2214). The tick pacing is set to the maximum
   (tickInterval 0, all ticks in one frame), which the code documents as
   having no effect on market dynamics (main.js:30-32).

   After each session the page's own mispricing is read with the page's
   own functions on the page's own live view:
       UI._mispricingByRound(Replay.buildLiveView(App.market, App.logger,
                                                   App.agents, App.ctx), App.config)
   and compared with runSession() for the same seed and session index.
   Beyond the per-round numbers, the full price history (every tick),
   the full trade list, the dividends, the replaced agent ids and every
   agent's final cash and inventory are compared for exact equality.

   Usage: node validate_browser.js [--browser edge|chrome|both]
   Output: validation/browser_validation.json and a printed summary.
   ===================================================================== */

const fs   = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');
const { runSession } = require('./run_session');
const { loadPlatform, APP_DEFAULTS } = require('./engine_loader');

const PLATFORM_INDEX = path.resolve(__dirname, '..', 'platform', 'index.html');
const PAGE_URL = 'file:///' + PLATFORM_INDEX.replace(/\\/g, '/');
const BROWSERS = {
  edge:   'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
};
const OUT_DIR = path.join(__dirname, 'validation');

/* ---- the batches -------------------------------------------------- */
// Batch A is the acceptance test of the brief. Batches B and C are extra
// coverage (heuristic branch alpha0 < 1, other N/R/r/rate, all six assets,
// cross-asset pairs with 0 < |corr| < 1, N = 100).
const BATCHES = [
  {
    name: 'A_acceptance_baseline',
    N: 10, R: 4, r: 4, srr: 0.5,
    tunables: { applyBias: false, applyNoise: true, expAlpha0: 1.0, expSigma0: 5, expOmega0: 0.6, expGammaAlpha: 0.15, expGammaSigma: 0.3 },
    sessions: [
      { seed: 1, pre: 'linearDeclining', post: 'linearDeclining' },
      { seed: 2, pre: 'linearDeclining', post: 'linearDeclining' },
      { seed: 3, pre: 'linearDeclining', post: 'linearDeclining' },
      { seed: 1, pre: 'cyclicalSine',    post: 'cyclicalSine' },
      { seed: 2, pre: 'cyclicalSine',    post: 'cyclicalSine' },
      { seed: 3, pre: 'cyclicalSine',    post: 'cyclicalSine' },
      { seed: 1, pre: 'jumpCrash',       post: 'jumpCrash' },
      { seed: 2, pre: 'jumpCrash',       post: 'jumpCrash' },
      { seed: 3, pre: 'jumpCrash',       post: 'jumpCrash' },
      { seed: 4, pre: 'linearGrowth',    post: 'linearDeclining' },
    ],
  },
  {
    name: 'B_extra_coverage',
    N: 20, R: 6, r: 5, srr: 0.3,
    tunables: { applyBias: true, applyNoise: true, expAlpha0: 0.8, expSigma0: 10, expOmega0: 0.9, expGammaAlpha: 0.15, expGammaSigma: 0.3 },
    sessions: [
      { seed: 1001, pre: 'constantPerpetual', post: 'constantPerpetual' },
      { seed: 1002, pre: 'linearGrowth',      post: 'linearGrowth' },
      { seed: 1003, pre: 'randomWalk',        post: 'randomWalk' },
      { seed: 1004, pre: 'linearDeclining',   post: 'cyclicalSine' },
      { seed: 1005, pre: 'cyclicalSine',      post: 'jumpCrash' },
      { seed: 1006, pre: 'jumpCrash',         post: 'randomWalk' },
      { seed: 1007, pre: 'randomWalk',        post: 'linearDeclining' },
      { seed: 1008, pre: 'constantPerpetual', post: 'linearGrowth' },
      { seed: 1009, pre: 'linearGrowth',      post: 'constantPerpetual' },
      { seed: 2309471234, pre: 'linearDeclining', post: 'linearDeclining' },
    ],
  },
  {
    name: 'C_N100',
    N: 100, R: 4, r: 4, srr: 0.5,
    tunables: { applyBias: false, applyNoise: true, expAlpha0: 1.0, expSigma0: 5, expOmega0: 0.6, expGammaAlpha: 0.15, expGammaSigma: 0.3 },
    sessions: [
      { seed: 5, pre: 'linearDeclining', post: 'linearDeclining' },
      { seed: 6, pre: 'randomWalk',      post: 'randomWalk' },
    ],
  },
];

/* ---- page side ---------------------------------------------------- */
async function openPage(browser, log) {
  const page = await browser.newPage();
  const blocked = [];
  const pageErrors = [];
  const consoleErrors = [];
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) req.continue();
    else { blocked.push(u); req.abort(); }
  });
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  await page.goto(PAGE_URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.App && App.engine && App.market && typeof UI !== 'undefined' && typeof Replay !== 'undefined', { timeout: 60000 });
  return { page, blocked, pageErrors, consoleErrors };
}

async function readDefaults(page) {
  return page.evaluate(() => JSON.parse(JSON.stringify({
    config: App.config, TOTAL_N: App.TOTAL_N, mix: App.mix, tunables: App.tunables,
    riskMix: App.riskMix, extendedConfig: App.extendedConfig, plan: App.plan,
    replacementRound: App.replacementRound, treatmentSize: App.treatmentSize,
    sessionRates: App.sessionRates, sessionAssets: App.sessionAssets, sessionAssetsPost: App.sessionAssetsPost,
    SESSION_RATE_DEFAULT: App.SESSION_RATE_DEFAULT,
    ExperienceConfig: ExperienceConfig, HEURISTIC_BETAS: HEURISTIC_BETAS,
    ticksPerPeriodUi: App.config.ticksPerPeriod,
  })));
}

async function runPageBatch(page, spec) {
  await page.evaluate((spec) => {
    if (App.TOTAL_N !== spec.N) App.setTotalN(spec.N);
    App.config.roundsPerSession = spec.R;
    App.replacementRound = spec.r;
    Object.assign(App.tunables, spec.tunables);
    const pad = (arr) => { const a = arr.slice(); while (a.length < 10) a.push(a[a.length - 1]); return a; };
    App.sessionRates      = new Array(10).fill(spec.srr);
    App.sessionAssets     = pad(spec.sessions.map(s => s.pre));
    App.sessionAssetsPost = pad(spec.sessions.map(s => s.post));
    App.config.tickInterval  = 0;
    App.config.ticksPerFrame = 1e9;
    window.__seedQueue = spec.sessions.map(s => s.seed);
    window.__seedCalls = 0;
    App._rollSeed = function () {
      window.__seedCalls++;
      const s = window.__seedQueue.shift();
      if (s == null) throw new Error('validation seed queue exhausted');
      return s;
    };
    window.__sessionT0 = Date.now();
    App.start();
  }, spec);

  const out = [];
  for (let s = 0; s < spec.sessions.length; s++) {
    await page.waitForFunction(
      (s) => Array.isArray(App._exportSessions) && App._exportSessions.length >= s + 1
        && (App._pendingSession === s + 1 || !App._batchRunning),
      { timeout: 900000, polling: 100 }, s,
    );
    const res = await page.evaluate(() => {
      const view = Replay.buildLiveView(App.market, App.logger, App.agents, App.ctx);
      const mp = UI._mispricingByRound(view, App.config);
      const evt = App.logger.events.find(e => e.type === 'round_4_replacement');
      const r = {
        seed: App.seed,
        seedCalls: window.__seedCalls,
        session: App.ctx.currentSession,
        pre: App.ctx.preReplacementAsset ? App.ctx.preReplacementAsset.id : null,
        assetAtEnd: App.market.assetType.id,
        treatmentSize: App.ctx.treatmentSize,
        corrAbs: App.ctx.sessionAssetCorrAbs,
        replacementRound: App.ctx.replacementRound,
        R: App.config.roundsPerSession,
        N: Object.keys(App.agents).length,
        tick: App.market.tick,
        mp,
        priceHistory: App.market.priceHistory.map(p => [p.tick, p.round, p.period, p.price, p.fv, p.bid, p.ask]),
        trades: App.market.trades.map(t => [t.timestamp, t.round, t.period, t.price, t.quantity, t.buyerId, t.sellerId]),
        dividends: App.market.dividendHistory.map(d => [d.round, d.period, d.value]),
        replaced: evt ? evt.replaced.map(x => x.id) : [],
        agents: Object.values(App.agents).map(a => [a.id, a.cash, a.inventory, a.roundsPlayed | 0]),
        wallMs: Date.now() - window.__sessionT0,
      };
      return JSON.parse(JSON.stringify(r));
    });
    out.push(res);
    if (s + 1 < spec.sessions.length) {
      await page.evaluate(() => { window.__sessionT0 = Date.now(); App.start(); });
    }
  }
  return out;
}

/* ---- runner side -------------------------------------------------- */
function runnerFor(spec, sess, sessionIndex, platform) {
  const t = spec.tunables;
  const cfg = {
    seed: sess.seed, sessionIndex, N: spec.N, R: spec.R, r: spec.r, srr: spec.srr,
    preAsset: sess.pre, postAsset: sess.post,
    alpha0: t.expAlpha0, sigma0: t.expSigma0, omega0: t.expOmega0,
    gammaAlpha: t.expGammaAlpha, gammaSigma: t.expGammaSigma,
    applyBias: t.applyBias, applyNoise: t.applyNoise,
  };
  const t0 = process.hrtime.bigint();
  const res = runSession(cfg, { platform, keepMarket: true });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const m = res.market, lg = res.logger, eng = res.engine;
  const evt = lg.events.find(e => e.type === 'round_4_replacement');
  return {
    cfg, ms,
    rounds: res.rounds,
    corrAbs: res.meta.transferWeightUsed,
    treatmentSize: res.meta.treatmentSize,
    priceHistory: m.priceHistory.map(p => [p.tick, p.round, p.period, p.price, p.fv, p.bid, p.ask]),
    trades: m.trades.map(t2 => [t2.timestamp, t2.round, t2.period, t2.price, t2.quantity, t2.buyerId, t2.sellerId]),
    dividends: m.dividendHistory.map(d => [d.round, d.period, d.value]),
    replaced: evt ? evt.replaced.map(x => x.id) : [],
    agents: Object.values(eng.agents).map(a => [a.id, a.cash, a.inventory, a.roundsPlayed | 0]),
  };
}

function firstDiff(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return { index: i, page: a[i], runner: b[i] };
  }
  return null;
}

function sigDigits(a, b) {
  if (a === b) return Infinity;
  const rel = Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
  return -Math.log10(rel);
}

async function main() {
  const which = (() => {
    const i = process.argv.indexOf('--browser');
    // Default chrome: on this machine msedge.exe 158 exits with code 0 at
    // launch under puppeteer (seen 2 Dec 2026), Chrome 158 launches.
    return i > 0 ? process.argv[i + 1] : 'chrome';
  })();
  const browserNames = which === 'both' ? ['chrome', 'edge'] : [which];
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const platform = loadPlatform();
  const report = { pageUrl: PAGE_URL, codeHash: platform.codeHash, hashes: platform.hashes, date: new Date().toISOString(), browsers: [] };

  for (const bname of browserNames) {
    const exe = BROWSERS[bname];
    if (!fs.existsSync(exe)) throw new Error(`browser not found: ${exe}`);
    const browser = await puppeteer.launch({
      executablePath: exe,
      headless: true,
      args: ['--no-first-run', '--no-default-browser-check', '--disable-background-networking',
             '--disable-component-update', '--disable-sync', '--disable-extensions',
             '--allow-file-access-from-files'],
    });
    const version = await browser.version();
    const bRep = { browser: bname, version, batches: [] };
    try {
      for (const spec of BATCHES) {
        if (bname !== browserNames[0] && spec.name !== 'A_acceptance_baseline') continue;
        const { page, blocked, pageErrors, consoleErrors } = await openPage(browser);
        const defaults = await readDefaults(page);
        const pageRes = await runPageBatch(page, spec);
        const sessions = [];
        for (let s = 0; s < spec.sessions.length; s++) {
          const sess = spec.sessions[s];
          const pr = pageRes[s];
          const rr = runnerFor(spec, sess, s + 1, platform);
          const roundCmp = [];
          let minDigits = Infinity, exactAll = true;
          for (let r = 1; r <= spec.R; r++) {
            const pm = pr.mp[r], rm = rr.rounds[r - 1];
            const dS = sigDigits(pm.signedPct, rm.signedPct);
            const dA = sigDigits(pm.absPct, rm.absPct);
            minDigits = Math.min(minDigits, dS, dA);
            const exact = pm.signedPct === rm.signedPct && pm.absPct === rm.absPct && pm.absMean === rm.absMean;
            if (!exact) exactAll = false;
            roundCmp.push({ round: r, pageSignedPct: pm.signedPct, runnerSignedPct: rm.signedPct,
                            pageAbsPct: pm.absPct, runnerAbsPct: rm.absPct, exact });
          }
          const diffs = {
            priceHistory: firstDiff(pr.priceHistory, rr.priceHistory),
            trades:       firstDiff(pr.trades, rr.trades),
            dividends:    firstDiff(pr.dividends, rr.dividends),
            replaced:     firstDiff(pr.replaced, rr.replaced),
            agents:       firstDiff(pr.agents, rr.agents),
          };
          const tickLevelIdentical = Object.values(diffs).every(d => d === null)
            && pr.priceHistory.length === rr.priceHistory.length && pr.trades.length === rr.trades.length;
          const pathIdentical = diffs.priceHistory === null && diffs.trades === null && diffs.replaced === null
            && diffs.agents === null && pr.priceHistory.length === rr.priceHistory.length && pr.trades.length === rr.trades.length;
          let dividendDiffCount = 0, dividendMaxRelDiff = 0;
          for (let i = 0; i < Math.max(pr.dividends.length, rr.dividends.length); i++) {
            const a = pr.dividends[i], b = rr.dividends[i];
            if (!a || !b) { dividendDiffCount++; continue; }
            if (a[2] !== b[2] || a[0] !== b[0] || a[1] !== b[1]) {
              dividendDiffCount++;
              const rel = Math.abs(a[2] - b[2]) / Math.max(Math.abs(a[2]), Math.abs(b[2]), 1e-300);
              if (rel > dividendMaxRelDiff) dividendMaxRelDiff = rel;
            }
          }
          sessions.push({
            session: s + 1, seed: sess.seed, pre: sess.pre, post: sess.post,
            pageSeed: pr.seed, pageSession: pr.session, pagePre: pr.pre, pageAssetAtEnd: pr.assetAtEnd,
            pageTreatmentSize: pr.treatmentSize, runnerTreatmentSize: rr.treatmentSize,
            pageCorrAbs: pr.corrAbs, runnerCorrAbs: rr.corrAbs,
            nPriceEntries: pr.priceHistory.length, nTrades: pr.trades.length,
            rounds: roundCmp,
            minSignificantDigits: minDigits === Infinity ? 'bit-identical' : minDigits,
            exactAllRounds: exactAll,
            pathIdentical, dividendDiffCount, dividendMaxRelDiff, nDividends: pr.dividends.length,
            tickLevelIdentical, diffs, pageWallMs: pr.wallMs, runnerMs: rr.ms,
          });
          const flag = exactAll && tickLevelIdentical ? 'EXACT'
            : (exactAll && pathIdentical
              ? `mispricing+path EXACT; ${dividendDiffCount} dividend(s) differ, max rel ${dividendMaxRelDiff.toExponential(2)}`
              : (minDigits >= 6 ? '>=6 digits' : 'MISMATCH'));
          console.log(`[${bname}] ${spec.name} s${s + 1} seed=${sess.seed} ${sess.pre}->${sess.post}: ` +
            roundCmp.map(x => `R${x.round} ${(x.pageSignedPct * 100).toFixed(4)}|${(x.runnerSignedPct * 100).toFixed(4)}`).join('  ') +
            `  ${flag}  trades=${pr.trades.length}`);
        }
        bRep.batches.push({
          name: spec.name, spec, defaultsAtLoad: defaults,
          blockedRequests: blocked, pageErrors, consoleErrors, sessions,
        });
        await page.close();
      }
    } finally {
      await browser.close();
    }
    report.browsers.push(bRep);
  }

  // Page defaults at load vs the runner's ported defaults.
  const d0 = report.browsers[0].batches[0].defaultsAtLoad;
  const defaultChecks = {
    config:         JSON.stringify(d0.config) === JSON.stringify(APP_DEFAULTS.config),
    TOTAL_N:        d0.TOTAL_N === APP_DEFAULTS.TOTAL_N,
    tunables:       JSON.stringify(d0.tunables) === JSON.stringify(APP_DEFAULTS.tunables),
    riskMix:        JSON.stringify(d0.riskMix) === JSON.stringify(APP_DEFAULTS.riskMix),
    extendedConfig: JSON.stringify(d0.extendedConfig) === JSON.stringify(APP_DEFAULTS.extendedConfig),
    plan:           d0.plan === APP_DEFAULTS.plan,
    replacementRound: d0.replacementRound === APP_DEFAULTS.replacementRound,
    sessionRates:   JSON.stringify(d0.sessionRates) === JSON.stringify(new Array(10).fill(APP_DEFAULTS.sessionRateDefault)),
    ExperienceConfig: JSON.stringify(d0.ExperienceConfig) === JSON.stringify(platform.original.ExperienceConfig),
    HEURISTIC_BETAS:  JSON.stringify(d0.HEURISTIC_BETAS) === JSON.stringify(platform.original.HEURISTIC_BETAS),
  };
  report.defaultChecks = defaultChecks;
  let allExact = true, allSix = true, nSessions = 0, nMpExact = 0, nPathExact = 0, nAllExact = 0, nDivDiff = 0, maxDivRel = 0;
  for (const b of report.browsers) for (const bt of b.batches) for (const s of bt.sessions) {
    nSessions++;
    if (s.exactAllRounds) nMpExact++;
    if (s.pathIdentical) nPathExact++;
    if (s.exactAllRounds && s.tickLevelIdentical) nAllExact++; else allExact = false;
    if (s.dividendDiffCount > 0) nDivDiff++;
    if (s.dividendMaxRelDiff > maxDivRel) maxDivRel = s.dividendMaxRelDiff;
    if (!(s.minSignificantDigits === 'bit-identical' || s.minSignificantDigits >= 6)) allSix = false;
  }
  report.summary = {
    nSessionsCompared: nSessions,
    nMispricingBitIdentical: nMpExact,
    nPricePathTradesAgentsBitIdentical: nPathExact,
    nEverythingBitIdentical: nAllExact,
    nSessionsWithDividendLastBitDiffs: nDivDiff,
    maxDividendRelDiff: maxDivRel,
    allExact,
    allAtLeastSixDigits: allSix,
  };
  const outFile = path.join(OUT_DIR, 'browser_validation.json');
  fs.writeFileSync(outFile, JSON.stringify(report, null, 1) + '\n');
  console.log('default checks:', JSON.stringify(defaultChecks));
  console.log('summary:', JSON.stringify(report.summary));
  console.log(`wrote ${outFile}`);
}

main().catch((err) => { console.error(err && err.stack || err); process.exit(1); });
