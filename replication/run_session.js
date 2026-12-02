'use strict';

/* =====================================================================
   run_session.js — one Plan I session of the Virtual Trading Platform,
   headless, on the original engine files (see engine_loader.js).

   runSession(config) → { config, meta, rounds: [...], periods: [...] }

   The session set-up is a port of App.rebuild() (main.js:1973-2102) as
   reached from App._runBatchSession() (main.js:2184-2325), the only path
   by which the site starts a session. Every ported block cites its
   source lines. The engine itself (Engine.step, agents, market, assets)
   is the original code, called tick by tick exactly as Engine.runToEnd()
   (engine.js:92-95) does.

   Instrumentation is read-only and is attached by wrapping, never by
   editing the platform files:
     - UtilityAgent.prototype.updateBelief: after the original returns,
       its `_lastBelief` (prior, posterior, alpha, sigma, omega, corr) is
       copied to the collector.
     - market.recordTick (per instance): after the original pushes the
       tick's priceHistory entry (engine.js:201, i.e. after all agents
       acted and before the period's dividend), the collector reads the
       entry, the last trade and every agent's cash and inventory.
   The browser comparison (validate_browser.js) checks that the
   instrumented runner gives the page's numbers tick for tick.

   Behavioural variants (all default OFF = as coded), each implemented
   as a runtime override and written into every output row:
     transferWeight     null | number in [0,1] replacing ctx.sessionAssetCorrAbs
     omegaSchedule      'asCoded' | 'off'  (ExperienceConfig.omegaStep = 0)
     sigmaSchedule      'asCoded' | 'off'  (ExperienceConfig.gammaSigma = 0)
     omegaFixed         null | number      (omega0 = x and omegaStep = 0)
     communication      true | false       (ctx.extended.communication = false;
                                            the site's own switch, engine.js:447 and
                                            agents.js:714)
     fvObserved         false | true       (RW and JC: the asset's modelBasedFV is
                                            replaced by its live fundamentalValue)
     enforceReservation false | true       (submitOrder wrapper: resting asks may not
                                            exceed shares, resting bids may not exceed cash)
   ===================================================================== */

const { loadPlatform, sessionAssetCorr, APP_DEFAULTS } = require('./engine_loader');

const ASSET_IDS = ['linearDeclining', 'constantPerpetual', 'linearGrowth', 'cyclicalSine', 'randomWalk', 'jumpCrash'];

/* Defaults = the website at the paper's baseline. Values not named in the
 * brief are the site's own defaults, with their source. */
const DEFAULTS = Object.freeze({
  seed:          1,
  sessionIndex:  1,          // batch session number 1..10; enters only the RW/JC path seed (assets.js:567)
  N:             10,         // main.js:61 TOTAL_N
  R:             4,          // main.js:49 roundsPerSession
  r:             4,          // main.js:161 replacementRound
  srr:           0.5,        // main.js:1400 SESSION_RATE_DEFAULT
  preAsset:      'linearDeclining',   // main.js:1422-1427 default asset (DEFAULT_ASSET_ID)
  postAsset:     null,       // null = same as preAsset (main.js:1438-1439)
  alpha0:        1.00,       // main.js:122
  sigma0:        5,          // main.js:124
  omega0:        0.60,       // main.js:126
  gammaAlpha:    0.15,       // main.js:123
  gammaSigma:    0.30,       // main.js:125
  betas:         Object.freeze({ anchor: 0.50, trend: 0.20, dividend: 0.20, narrative: 0.10 }), // main.js:133-136
  applyBias:     false,      // paper baseline OFF; site default is ON (main.js:91) but inert: biasMode 'none' for all (agents.js:1342)
  applyNoise:    true,       // main.js:92
  riskMix:       Object.freeze({ loving: 33, neutral: 34, averse: 33 }), // main.js:214
  T:             20,         // main.js:50
  ticksPerPeriod: 18,        // main.js:51
  // variants
  transferWeight:     null,
  omegaSchedule:      'asCoded',
  sigmaSchedule:      'asCoded',
  omegaFixed:         null,
  communication:      true,  // main.js:221
  fvObserved:         false,
  enforceReservation: false,
  // Endowment variant (added 2 December 2026, after the browser validation): null = the site's
  // ENDOWMENT_DEFAULT (cash 800..1200, inventory 2..4, agents.js:1237-1242). A number replaces that
  // bound. Passed to the platform's own sampleAgents(..., {endowment}) (agents.js:1273), which draws
  // the same number of random numbers whatever the bounds.
  cashMin:            null,
  cashMax:            null,
  invMin:             null,
  invMax:             null,
  // runner option (does not change outcomes; validated): skip per-tick replay snapshots,
  // verbose logger streams, and scan-based message lookup.
  lean:               true,
});

const ALLOWED_KEYS = new Set(Object.keys(DEFAULTS));

function normalizeConfig(user) {
  const u = user || {};
  for (const k of Object.keys(u)) {
    if (!ALLOWED_KEYS.has(k)) throw new Error(`runSession: unknown config key "${k}"`);
  }
  const c = Object.assign({}, DEFAULTS, u);
  c.betas   = Object.assign({}, DEFAULTS.betas, u.betas || {});
  c.riskMix = Object.assign({}, DEFAULTS.riskMix, u.riskMix || {});
  if (c.postAsset == null) c.postAsset = c.preAsset;
  const isInt = x => Number.isInteger(x);
  if (!isInt(c.seed) || c.seed < 1 || c.seed > 0xFFFFFFFF) throw new Error('seed must be an integer in [1, 2^32-1]');
  if (!isInt(c.sessionIndex) || c.sessionIndex < 1 || c.sessionIndex > 10) throw new Error('sessionIndex must be 1..10');
  if (!isInt(c.N) || c.N < 2 || c.N > 100) throw new Error('N must be an integer in [2, 100] (site slider: 6..100)');
  if (!isInt(c.R) || c.R < 1) throw new Error('R must be a positive integer');
  if (!isInt(c.r) || c.r < 2 || c.r > c.R) throw new Error('r must be an integer in [2, R]');
  if (!(c.srr >= 0 && c.srr <= 1)) throw new Error('srr must be in [0, 1]');
  for (const a of [c.preAsset, c.postAsset]) if (!ASSET_IDS.includes(a)) throw new Error(`unknown asset "${a}"`);
  if (!isInt(c.T) || c.T < 1) throw new Error('T must be a positive integer');
  if (!isInt(c.ticksPerPeriod) || c.ticksPerPeriod < 1) throw new Error('ticksPerPeriod must be a positive integer');
  if (c.transferWeight != null && !(c.transferWeight >= 0 && c.transferWeight <= 1)) throw new Error('transferWeight must be null or in [0,1]');
  if (!['asCoded', 'off'].includes(c.omegaSchedule)) throw new Error('omegaSchedule must be asCoded|off');
  if (!['asCoded', 'off'].includes(c.sigmaSchedule)) throw new Error('sigmaSchedule must be asCoded|off');
  if (c.omegaFixed != null && !Number.isFinite(c.omegaFixed)) throw new Error('omegaFixed must be null or a number');
  for (const k of ['cashMin', 'cashMax', 'invMin', 'invMax']) {
    if (c[k] != null && !(Number.isFinite(c[k]) && c[k] >= 0)) throw new Error(`${k} must be null or a non-negative number`);
  }
  if (c.invMin != null && !isInt(c.invMin)) throw new Error('invMin must be an integer');
  if (c.invMax != null && !isInt(c.invMax)) throw new Error('invMax must be an integer');
  c.communication      = !!c.communication;
  c.fvObserved         = !!c.fvObserved;
  c.enforceReservation = !!c.enforceReservation;
  c.applyBias          = !!c.applyBias;
  c.applyNoise         = !!c.applyNoise;
  c.lean               = !!c.lean;
  return c;
}

let _sharedPlatform = null;
function getPlatform() {
  if (!_sharedPlatform) _sharedPlatform = loadPlatform();
  return _sharedPlatform;
}

/* Install the read-only belief probe once per platform context. */
function installBeliefProbe(P) {
  const UA = P.g.UtilityAgent;
  if (UA.prototype.__replicationProbe) return;
  const orig = UA.prototype.updateBelief;
  UA.prototype.updateBelief = function (market, ctx, rng) {
    const out = orig.call(this, market, ctx, rng);
    const rep = ctx && ctx.__replication;
    if (rep) rep.onBelief(this, market);
    return out;
  };
  UA.prototype.__replicationProbe = true;
}

function fvObservedAsset(asset) {
  // Same asset object in every respect except that the agent's model value
  // is the live fundamental value of the current period.
  const w = Object.assign(Object.create(Object.getPrototypeOf(asset)), asset);
  w.modelBasedFV = function (period, state) { return asset.fundamentalValue(period, state); };
  return w;
}

function newRoundStat() {
  return {
    nEntries: 0, nPriced: 0, nUnpriced: 0, nStale: 0,
    negInv: 0, negCash: 0, agentTicks: 0,
    nTrades: 0, volume: 0, tradeSignedSum: 0,
    nov: { n: 0, alpha: 0, sigma: 0, omega: 0 },
    vet: { n: 0, alpha: 0, sigma: 0, omega: 0, kMin: Infinity, kMax: -Infinity },
    corrApplied: null,
    reservationRejects: 0,
  };
}
function newPeriodStat() {
  return {
    fv: null, fvTilde: null, ticks: 0, nPriced: 0, lastPriceEnd: null,
    negInv: 0, negCash: 0,
    nTrades: 0, volume: 0, pq: 0, lastTradePrice: null, tradeSignedSum: 0,
    dividend: null,
    nov: { n: 0, prior: 0, post: 0 },
    vet: { n: 0, prior: 0, post: 0 },
  };
}

/**
 * runSession(config, { platform }) — one session; returns per-round and
 * per-period results. See DEFAULTS for the config fields.
 */
function runSession(userConfig, opts = {}) {
  const P   = opts.platform || getPlatform();
  const g   = P.g;
  const cfg = normalizeConfig(userConfig);
  installBeliefProbe(P);

  /* --- module-level mutable state: reset every session -------------- */
  // rebuild(): main.js:1975-1976
  g.Order.nextId = 1;
  g.Trade.nextId = 1;
  // _syncTunableConfigs(): main.js:1792-1805. ExperienceConfig is first
  // restored to the file's own values (utility.js:147-155) because the
  // variants below change omegaStep / gammaSigma.
  const EC = g.ExperienceConfig;
  Object.assign(EC, P.original.ExperienceConfig);
  EC.alpha0     = cfg.alpha0;
  EC.gammaAlpha = cfg.gammaAlpha;
  EC.sigma0     = cfg.sigma0;
  EC.gammaSigma = cfg.gammaSigma;
  EC.omega0     = cfg.omega0;
  if (cfg.omegaSchedule === 'off') EC.omegaStep = 0;
  if (cfg.sigmaSchedule === 'off') EC.gammaSigma = 0;
  if (cfg.omegaFixed != null) { EC.omega0 = cfg.omegaFixed; EC.omegaStep = 0; }
  const HB = g.HEURISTIC_BETAS;
  Object.assign(HB, P.original.HEURISTIC_BETAS);
  HB.anchor    = cfg.betas.anchor;
  HB.trend     = cfg.betas.trend;
  HB.dividend  = cfg.betas.dividend;
  HB.narrative = cfg.betas.narrative;

  /* --- App state the site would hold (main.js defaults + cell) ------- */
  const tunables = Object.assign({}, APP_DEFAULTS.tunables, {     // main.js:83-137
    applyBias:     cfg.applyBias,
    applyNoise:    cfg.applyNoise,
    expAlpha0:     cfg.alpha0,
    expGammaAlpha: cfg.gammaAlpha,
    expSigma0:     cfg.sigma0,
    expGammaSigma: cfg.gammaSigma,
    expOmega0:     cfg.omega0,
    betaAnchor:    cfg.betas.anchor,
    betaTrend:     cfg.betas.trend,
    betaDividend:  cfg.betas.dividend,
    betaNarrative: cfg.betas.narrative,
  });
  const config = Object.assign({}, APP_DEFAULTS.config, {           // main.js:48-55
    roundsPerSession: cfg.R,
    periods:          cfg.T,
    ticksPerPeriod:   cfg.ticksPerPeriod,
  });
  // _runBatchSession: main.js:2211-2212 → _rateToTreatment main.js:1527-1530 (original code)
  const treatmentSize = P.fromMain._rateToTreatment.call({ TOTAL_N: cfg.N }, cfg.srr);
  // ctx.sessionAssetCorrAbs: main.js:2081-2084 → _sessionAssetCorr main.js:1504-1522 (original code)
  const corr = sessionAssetCorr(P, cfg.preAsset, cfg.postAsset, config);
  const transferWeightCoded = corr.abs;
  const transferWeightUsed  = cfg.transferWeight != null ? cfg.transferWeight : transferWeightCoded;

  /* --- rebuild(): main.js:1995-2091 -------------------------------- */
  const seed = cfg.seed >>> 0;
  const rng  = g.makeRNG(seed);                                     // main.js:1995
  const mix  = { F: 0, T: 0, R: 0, U: cfg.N };                      // main.js:1325 setTotalN
  const sampleRng = g.makeRNG((seed ^ 0xA5A5A5A5) >>> 0);           // main.js:2003
  const sampleOpts = { riskMix: cfg.riskMix };                      // main.js:2004-2006
  if (cfg.cashMin != null || cfg.cashMax != null || cfg.invMin != null || cfg.invMax != null) {
    const E = g.ENDOWMENT_DEFAULT;                                  // agents.js:1237-1242
    sampleOpts.endowment = {                                        // variant: agents.js:1273 reads options.endowment
      cashMin: cfg.cashMin != null ? cfg.cashMin : E.cashMin,
      cashMax: cfg.cashMax != null ? cfg.cashMax : E.cashMax,
      invMin:  cfg.invMin  != null ? cfg.invMin  : E.invMin,
      invMax:  cfg.invMax  != null ? cfg.invMax  : E.invMax,
    };
    if (sampleOpts.endowment.cashMax < sampleOpts.endowment.cashMin || sampleOpts.endowment.invMax < sampleOpts.endowment.invMin) {
      throw new Error('endowment bounds: max below min');
    }
  }
  const specs = g.sampleAgents(mix, sampleRng, sampleOpts);
  const agents = g.buildAgentsFromSpecs(specs, {                    // main.js:2008-2011
    biasAmount:     tunables.biasAmount,
    valuationNoise: tunables.valuationNoise,
  });
  const market = new g.Market(config);                              // main.js:2012
  const isPathAsset = id => id === 'randomWalk' || id === 'jumpCrash';
  const assetObj = (id) => {
    const a = g.getAssetType(id);
    return (cfg.fvObserved && isPathAsset(id)) ? fvObservedAsset(a) : a;
  };
  // opts.assetOverride(g): a labelled variant used by the payoff-consistent markets of
  // free_markets.js. It returns an asset object that follows the contract of js/assets.js and
  // replaces the asset named in the configuration for the whole session.
  const activeAsset = typeof opts.assetOverride === 'function' ? opts.assetOverride(g) : assetObj(cfg.preAsset);
  market.setAsset(activeAsset, cfg.sessionIndex, 1, seed);          // main.js:2016-2017
  const postAsset = cfg.postAsset !== cfg.preAsset ? assetObj(cfg.postAsset) : null; // main.js:2022, 2075-2076
  const logger = new g.Logger();                                    // main.js:2023
  const messageBus = new g.MessageBus();                            // main.js:2027
  const agentIds = Object.keys(agents).map(Number);                 // main.js:2028
  const trustTracker = new g.TrustTracker(agentIds);                // main.js:2029
  const ctx = {                                                     // main.js:2030-2090
    seed,
    messageBus,
    trustTracker,
    extended:      { communication: cfg.communication, deception: APP_DEFAULTS.extendedConfig.deception },
    tunables,
    agentSpecs:    specs,
    plan:          'I',
    aiConfig:      Object.assign({}, APP_DEFAULTS.aiConfig),
    llmActions:    {},
    treatmentSize,
    replacementRound: cfg.r,
    currentSession:   cfg.sessionIndex,                             // also main.js:2220
    preReplacementAsset:  activeAsset,
    postReplacementAsset: postAsset,
    sessionAssetCorrAbs:  transferWeightUsed,
    heuristicBetas:       HB,
  };
  const engine = new g.Engine(market, agents, logger, config, rng, ctx); // main.js:2091

  /* --- outcome-neutral speed-ups (validated equal to lean = false) --- */
  if (cfg.lean) {
    engine._captureSnapshot = function () { return { tick: market.tick }; };
    logger.snapshot      = function () {};
    logger.logTrace      = function () {};
    logger.logValuation  = function () {};
    logger.logUtility    = function () {};
    logger.logEvaluation = function () {};
    logger.logMessage    = function () {};
    // Indexed copy of MessageBus.byPeriod (messaging.js:51-59): same
    // messages, same order, without scanning the whole session's bus.
    const index = new Map();
    const origPost = messageBus.post;
    messageBus.post = function (msg) {
      origPost.call(this, msg);
      const key = msg.round + '|' + msg.period;
      let arr = index.get(key);
      if (!arr) { arr = []; index.set(key, arr); }
      arr.push(msg);
    };
    const origBy = messageBus.byPeriod;
    messageBus.byPeriod = function (period, round) {
      if (round == null) return origBy.call(this, period, round);
      const arr = index.get(round + '|' + period);
      return arr ? arr.slice() : [];
    };
  }

  /* --- collector ----------------------------------------------------- */
  const R = cfg.R, T = cfg.T;
  const rounds  = [];
  const periods = [];
  for (let r = 1; r <= R; r++) {
    rounds[r] = newRoundStat();
    periods[r] = [];
    for (let p = 1; p <= T; p++) periods[r][p] = newPeriodStat();
  }
  const rep = {
    onBelief(agent, mkt) {
      const b = agent._lastBelief;
      if (!b) return;
      const rs = rounds[mkt.round], ps = periods[mkt.round][mkt.period];
      const k  = agent.roundsPlayed | 0;
      if (k === 0) {
        rs.nov.n++; rs.nov.alpha += b.alpha; rs.nov.sigma += b.sigma; rs.nov.omega += b.omega;
        ps.nov.n++; ps.nov.prior += b.prior; ps.nov.post += b.post;
      } else {
        rs.vet.n++; rs.vet.alpha += b.alpha; rs.vet.sigma += b.sigma; rs.vet.omega += b.omega;
        if (k < rs.vet.kMin) rs.vet.kMin = k;
        if (k > rs.vet.kMax) rs.vet.kMax = k;
        ps.vet.n++; ps.vet.prior += b.prior; ps.vet.post += b.post;
      }
      if (b.corrAbs != null) rs.corrApplied = b.corrAbs;
    },
    onTick(mkt) {
      const e  = mkt.priceHistory[mkt.priceHistory.length - 1];
      const rs = rounds[e.round], ps = periods[e.round][e.period];
      rs.nEntries++;
      ps.ticks++;
      ps.fv = e.fv;
      ps.fvTilde = mkt.modelBasedFV();
      ps.lastPriceEnd = e.price;
      if (e.price != null) {
        rs.nPriced++; ps.nPriced++;
        const lt = mkt.trades[mkt.trades.length - 1];
        if (lt && lt.round === e.round && lt.period < e.period) rs.nStale++;
      } else {
        rs.nUnpriced++;
      }
      const ag = engine.agents;
      for (const id in ag) {
        const a = ag[id];
        if (a.inventory < 0) { rs.negInv++; ps.negInv++; }
        if (a.cash < 0)      { rs.negCash++; ps.negCash++; }
        rs.agentTicks++;
      }
    },
  };
  ctx.__replication = rep;
  const origRecordTick = market.recordTick;
  market.recordTick = function () {
    origRecordTick.call(this);
    rep.onTick(this);
  };

  if (cfg.enforceReservation) {
    const origSubmit = market.submitOrder;
    market.submitOrder = function (order, agent) {
      if (order.side === 'ask') {
        let resting = 0;
        for (const o of this.book.asks) if (o.agentId === agent.id) resting += o.remaining;
        if (agent.inventory < order.remaining + resting) { rounds[this.round].reservationRejects++; return []; }
      } else {
        let resting = 0;
        for (const o of this.book.bids) if (o.agentId === agent.id) resting += o.price * o.remaining;
        if (agent.cash < order.price * order.remaining + resting) { rounds[this.round].reservationRejects++; return []; }
      }
      return origSubmit.call(this, order, agent);
    };
  }

  /* --- post-processing ----------------------------------------------- */
  // Wrapped in a function so that the language-model runner
  // (run_session_llm.js) can drive the engine asynchronously and then
  // call it; for Plan I it is called right after the synchronous loop
  // below, so the statements run in the same order as before.
  const finish = () => {
  // Displayed mispricing: the page's own function (ui.js:2094-2116).
  const mp = P.fromUi._mispricingByRound({ priceHistory: market.priceHistory }, config);
  // Same entries, denominator P.
  const overP = [];
  for (let r = 1; r <= R; r++) overP[r] = { s: 0, n: 0, zeroP: 0 };
  for (const p of market.priceHistory) {
    if (p == null || p.price == null || p.fv == null || !Number.isFinite(p.fv) || p.fv === 0) continue; // same filter, ui.js:2100
    const r = p.round;
    if (r < 1 || r > R) continue;
    if (p.price === 0) { overP[r].zeroP++; continue; }
    overP[r].s += (p.price - p.fv) / p.price;
    overP[r].n++;
  }
  // Trades.
  for (const t of market.trades) {
    const rs = rounds[t.round], ps = periods[t.round][t.period];
    const dev = (t.price - ps.fv) / ps.fv;
    rs.nTrades++; rs.volume += t.quantity; rs.tradeSignedSum += dev;
    ps.nTrades++; ps.volume += t.quantity; ps.pq += t.price * t.quantity;
    ps.lastTradePrice = t.price; ps.tradeSignedSum += dev;
  }
  for (const d of market.dividendHistory) periods[d.round][d.period].dividend = d.value;

  // Replacement event (logger.events is kept in lean mode).
  const replEvt = logger.events.find(e => e.type === 'round_4_replacement') || null;
  const replacedIds = replEvt ? replEvt.replaced.map(x => x.id) : [];

  const assetInRound = r => (r >= cfg.r ? cfg.postAsset : cfg.preAsset);
  const nz = x => (x === Infinity || x === -Infinity ? null : x);
  const div = (a, b) => (b > 0 ? a / b : null);

  const roundRows = [];
  for (let r = 1; r <= R; r++) {
    const rs = rounds[r];
    const m  = mp[r];
    let fvSum = 0, nP = 0, rdSum = 0, radSum = 0, nTradeP = 0;
    for (let p = 1; p <= T; p++) {
      const ps = periods[r][p];
      fvSum += ps.fv; nP++;
      if (ps.volume > 0) {
        const vwap = ps.pq / ps.volume;
        rdSum  += vwap - ps.fv;
        radSum += Math.abs(vwap - ps.fv);
        nTradeP++;
      }
    }
    const meanFV = fvSum / nP;
    roundRows.push({
      round: r,
      asset: assetInRound(r),
      isPostReplacement: r >= cfg.r,
      signedPct:      m ? m.signedPct : null,
      absPct:         m ? m.absPct : null,
      absMean:        m ? m.absMean : null,
      signedPctOverP: div(overP[r].s, overP[r].n),
      nZeroPriceEntries: overP[r].zeroP,
      tradeSignedPct: div(rs.tradeSignedSum, rs.nTrades),
      RD:  nTradeP > 0 ? (rdSum / nTradeP) / Math.abs(meanFV) : null,
      RAD: nTradeP > 0 ? (radSum / nTradeP) / Math.abs(meanFV) : null,
      meanFV,
      nPeriodsWithTrades: nTradeP,
      nPeriodsNoTrade: T - nTradeP,
      nEntries: rs.nEntries,
      nPriced: rs.nPriced,
      nUnpriced: rs.nUnpriced,
      nTrades: rs.nTrades,
      volume: rs.volume,
      staleShare: div(rs.nStale, rs.nPriced),
      negInvAgentTicks: rs.negInv,
      negCashAgentTicks: rs.negCash,
      agentTicks: rs.agentTicks,
      shareNovice: div(rs.nov.n, rs.nov.n + rs.vet.n),
      transferWeightApplied: rs.corrApplied,
      novAlpha: div(rs.nov.alpha, rs.nov.n),
      novSigma: div(rs.nov.sigma, rs.nov.n),
      novOmega: div(rs.nov.omega, rs.nov.n),
      vetAlpha: div(rs.vet.alpha, rs.vet.n),
      vetSigma: div(rs.vet.sigma, rs.vet.n),
      vetOmega: div(rs.vet.omega, rs.vet.n),
      vetKmin: nz(rs.vet.kMin),
      vetKmax: nz(rs.vet.kMax),
      reservationRejects: rs.reservationRejects,
    });
  }
  const periodRows = [];
  for (let r = 1; r <= R; r++) {
    for (let p = 1; p <= T; p++) {
      const ps = periods[r][p];
      periodRows.push({
        round: r,
        period: p,
        asset: assetInRound(r),
        fv: ps.fv,
        fvTilde: ps.fvTilde,
        vwap: ps.volume > 0 ? ps.pq / ps.volume : null,
        lastTradePrice: ps.lastTradePrice,
        lastPriceEndOfPeriod: ps.lastPriceEnd,
        volume: ps.volume,
        nTrades: ps.nTrades,
        tradeSignedMean: div(ps.tradeSignedSum, ps.nTrades),
        dividend: ps.dividend,
        priorMeanNovice: div(ps.nov.prior, ps.nov.n),
        postMeanNovice:  div(ps.nov.post, ps.nov.n),
        nNoviceAgentTicks: ps.nov.n,
        priorMeanVet: div(ps.vet.prior, ps.vet.n),
        postMeanVet:  div(ps.vet.post, ps.vet.n),
        nVetAgentTicks: ps.vet.n,
        negInvAgentTicks: ps.negInv,
        negCashAgentTicks: ps.negCash,
      });
    }
  }

  const meta = {
    codeHash: P.codeHash,
    treatmentSize,
    corrSigned: corr.signed,
    transferWeightCoded,
    transferWeightUsed,
    replacedIds,
    nTicks: market.tick,
    nTradesSession: market.trades.length,
  };
  const out = { config: cfg, meta, rounds: roundRows, periods: periodRows };
  if (opts.keepMarket) {
    out.market = market;
    out.logger = logger;
    out.engine = engine;
  }
  return out;
  };  // end of finish()

  /* --- run ------------------------------------------------------------ */
  if (typeof opts.asyncRun === 'function') {
    // Language-model plans: the caller steps the engine and awaits the
    // model's answers at period boundaries. Returns a Promise.
    const state = { P, g, cfg, config, tunables, specs, engine, market, logger, ctx, rounds, periods };
    return Promise.resolve(opts.asyncRun(state)).then(() => finish());
  }
  // Plan I: identical to Engine.runToEnd() (engine.js:92-95)
  while (!engine.isFinished()) engine.step();
  return finish();
}

module.exports = { runSession, normalizeConfig, DEFAULTS, ASSET_IDS, getPlatform };

if (require.main === module) {
  // node run_session.js '{"seed":7,"preAsset":"cyclicalSine"}'
  const arg = process.argv[2] ? JSON.parse(process.argv[2]) : {};
  const t0 = process.hrtime.bigint();
  const res = runSession(arg);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const show = res.rounds.map(r => ({
    round: r.round, asset: r.asset,
    signedPct: r.signedPct == null ? null : +(r.signedPct * 100).toFixed(4),
    absPct: r.absPct == null ? null : +(r.absPct * 100).toFixed(4),
    RD: r.RD, nTrades: r.nTrades, shareNovice: r.shareNovice,
    novOmega: r.novOmega, vetOmega: r.vetOmega, w: r.transferWeightApplied,
  }));
  console.table(show);
  console.log(JSON.stringify(res.meta));
  console.log(`elapsed ${ms.toFixed(0)} ms`);
}
