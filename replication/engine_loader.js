'use strict';

/* =====================================================================
   engine_loader.js — load the ORIGINAL simulator files into a Node vm
   context, unmodified, in the same order as platform/index.html
   (lines 2669-2822), and expose what the headless runner needs.

   Loaded verbatim (no edits, no patches):
     utility.js, messaging.js, assets.js, market.js, agents.js,
     logger.js, engine.js
   Not loaded: mathml.js, viz.js, ui.js, replay.js, ziputil.js (DOM /
   canvas), ai.js (LLM; Plan I never reaches it — engine.js:551-553
   returns before touching `AI`), main.js (DOM-bound App object).

   Pure pieces of ui.js and main.js are not re-typed: their source text
   is cut out of the original files at load time (brace matching, see
   extractMethod) and compiled inside the same vm context, so they run
   against the same asset registry. The block boundaries found are
   recorded in `extracted` with file:line so they can be cited.

   Everything that exists only inside DOM-bound code in main.js (the
   App defaults and rebuild()) is ported in run_session.js / here, with
   file:line citations next to every ported block.

   Stubs given to the context: `console` (silent) and timers (the
   engine's setTimeout loop is never used; the runner calls step()).
   Math.random inside the context is replaced, after loading, by a
   function that throws, so any unseeded draw on the Plan I path would
   abort the session instead of silently breaking reproducibility.
   ===================================================================== */

const fs     = require('fs');
const path   = require('path');
const vm     = require('vm');
const crypto = require('crypto');

const PLATFORM_DIR = path.resolve(__dirname, '..', 'platform');
const JS_DIR       = path.join(PLATFORM_DIR, 'js');

// Same relative order as the <script> tags in platform/index.html:2669-2822.
const ENGINE_FILES = [
  'utility.js',
  'messaging.js',
  'assets.js',
  'market.js',
  'agents.js',
  'logger.js',
  'engine.js',
];

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function lineOf(src, index) {
  let n = 1;
  for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) n++;
  return n;
}

/* Cut the source text of an object-literal method `name(...) { ... }`
 * written at two-space indentation (the style of App in main.js and
 * UI in ui.js) out of `src`. Brace matching skips string literals,
 * template literals and comments. The extracted methods contain no
 * regex literals and no nested templates (checked by eye; the browser
 * comparison checks the result). */
function extractMethod(src, name, file) {
  const re = new RegExp('\\n  ' + name + '\\s*\\(');
  const m  = re.exec(src);
  if (!m) throw new Error(`extractMethod: ${name} not found in ${file}`);
  const start = m.index + 3;             // skip "\n  "
  let i = src.indexOf('(', start);
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) break; }
  }
  i = src.indexOf('{', i);
  let d = 0, j = i, end = -1;
  while (j < src.length) {
    const c = src[j], n = src[j + 1];
    if (c === '/' && n === '/') { j = src.indexOf('\n', j); if (j < 0) break; continue; }
    if (c === '/' && n === '*') { j = src.indexOf('*/', j + 2) + 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; j++;
      while (j < src.length && src[j] !== q) { if (src[j] === '\\') j++; j++; }
      j++;
      continue;
    }
    if (c === '{') d++;
    else if (c === '}') { d--; if (d === 0) { end = j; break; } }
    j++;
  }
  if (end < 0) throw new Error(`extractMethod: unbalanced braces for ${name} in ${file}`);
  const text = src.slice(start, end + 1);
  return { name, file, text, startLine: lineOf(src, start), endLine: lineOf(src, end) };
}

/* ---- Site defaults ported from main.js (DOM-bound App object) ---- */
const APP_DEFAULTS = Object.freeze({
  // main.js:48-55 App.config
  config: Object.freeze({
    roundsPerSession: 4,
    periods:          20,
    ticksPerPeriod:   18,
    dividendMean:     10,
    tickInterval:     275,
    ticksPerFrame:    1,
  }),
  // main.js:61 App.TOTAL_N, main.js:70 App.mix
  TOTAL_N: 10,
  // main.js:83-137 App.tunables (verbatim values)
  tunables: Object.freeze({
    naivePriorWeight:     0.6,
    skepticalPriorWeight: 0.9,
    adaptiveWeightCap:    0.5,
    passiveFillProb:      0.3,
    trustAlpha:           0.30,
    valuationNoise:       0.03,
    biasAmount:           0.15,
    applyBias:            true,
    applyNoise:           true,
    applyRegulator:          false,
    regulatorThreshold:      0,
    applyBoundedRationality: false,
    expAlpha0:      1.00,
    expGammaAlpha:  0.15,
    expSigma0:      5,
    expGammaSigma:  0.30,
    expOmega0:      0.60,
    betaAnchor:     0.50,
    betaTrend:      0.20,
    betaDividend:   0.20,
    betaNarrative:  0.10,
  }),
  // main.js:148 App.plan
  plan: 'I',
  // main.js:161 App.replacementRound
  replacementRound: 4,
  // main.js:1400 SESSION_RATE_DEFAULT (App.sessionRates filled with it, main.js:1403)
  sessionRateDefault: 0.50,
  // main.js:1397-1398 slider range of the per-session replacement rate
  sessionRateMin: 0.10,
  sessionRateMax: 1.00,
  // main.js:214 App.riskMix
  riskMix: Object.freeze({ loving: 33, neutral: 34, averse: 33 }),
  // main.js:220-223 App.extendedConfig
  extendedConfig: Object.freeze({ communication: true, deception: true }),
  // main.js:209 App.aiConfig (empty key; Plan I never reads it)
  aiConfig: Object.freeze({ provider: '', apiKey: '', endpoint: '', model: '' }),
});

const GLOBAL_NAMES = [
  'makeRNG', 'Engine',
  'Order', 'Trade', 'OrderBook', 'Market',
  'Logger', 'MessageBus', 'TrustTracker',
  'Agent', 'UtilityAgent', 'UTILITY_DEFAULTS', 'tunable',
  'sampleAgents', 'buildAgentsFromSpecs', 'distributeRiskPrefs', 'sampleEndowment',
  'AGENT_NAMES', 'ENDOWMENT_DEFAULT',
  'ExperienceConfig', 'experienceFactors', 'experienceEffective',
  'HEURISTIC_BETAS', 'heuristicValue', 'gaussianDraw', 'computeUtility', 'CRRA_RHO_RANGES',
  'ASSET_TYPES', 'ASSET_TYPES_BY_ID', 'getAssetType', 'DEFAULT_ASSET_ID',
  'expectedAssetFvPath', 'assetFvPathSeed', 'sampleAssetFvPath', 'preSampleAssetPath',
];

/**
 * loadPlatform({ guardMathRandom = true }) → platform handle:
 *   context    the vm context holding the original code
 *   g          the original globals (classes, functions, config objects)
 *   fromMain   { _pearson, _ensureSessionAssets, _sessionAssetCorr, _rateToTreatment }
 *   fromUi     { _mispricingByRound }
 *   extracted  [{ file, name, startLine, endLine }]
 *   hashes     { file: sha256 } for every platform file read
 *   codeHash   sha256 over the hashes (one id for the code version)
 *   original   { ExperienceConfig, HEURISTIC_BETAS } copies taken at load
 *   APP_DEFAULTS
 */
function loadPlatform(opts = {}) {
  const guardMathRandom = opts.guardMathRandom !== false;
  const silent = () => {};
  const sandbox = {
    console: { log: silent, info: silent, warn: silent, error: silent, table: silent, debug: silent },
    setTimeout: () => 0,
    clearTimeout: silent,
  };
  const context = vm.createContext(sandbox);
  const hashes = {};
  for (const f of ENGINE_FILES) {
    const full = path.join(JS_DIR, f);
    const buf  = fs.readFileSync(full);
    hashes['js/' + f] = sha256(buf);
    vm.runInContext(buf.toString('utf8'), context, { filename: full });
  }

  const g = vm.runInContext('({' + GLOBAL_NAMES.join(', ') + '})', context);

  // Pure methods cut out of the DOM-bound files.
  const mainSrcBuf = fs.readFileSync(path.join(JS_DIR, 'main.js'));
  const uiSrcBuf   = fs.readFileSync(path.join(JS_DIR, 'ui.js'));
  hashes['js/main.js'] = sha256(mainSrcBuf);
  hashes['js/ui.js']   = sha256(uiSrcBuf);
  const mainSrc = mainSrcBuf.toString('utf8');
  const uiSrc   = uiSrcBuf.toString('utf8');
  const extracted = [];
  const compile = (src, name, file) => {
    const ex = extractMethod(src, name, file);
    extracted.push({ file: ex.file, name: ex.name, startLine: ex.startLine, endLine: ex.endLine });
    return vm.runInContext('(function ' + ex.text + ')', context, { filename: `${file}#${name}` });
  };
  const fromMain = {
    _pearson:             compile(mainSrc, '_pearson',             'js/main.js'),
    _ensureSessionAssets: compile(mainSrc, '_ensureSessionAssets', 'js/main.js'),
    _sessionAssetCorr:    compile(mainSrc, '_sessionAssetCorr',    'js/main.js'),
    _rateToTreatment:     compile(mainSrc, '_rateToTreatment',     'js/main.js'),
  };
  const fromUi = {
    _mispricingByRound:   compile(uiSrc, '_mispricingByRound', 'js/ui.js'),
  };

  if (guardMathRandom) {
    vm.runInContext(
      'Math.random = function () { throw new Error("unseeded Math.random() called inside the engine"); };',
      context,
    );
  }

  const original = {
    ExperienceConfig: Object.assign({}, g.ExperienceConfig),
    HEURISTIC_BETAS:  Object.assign({}, g.HEURISTIC_BETAS),
  };

  const codeHash = sha256(Object.keys(hashes).sort().map(k => k + ':' + hashes[k]).join('\n'));

  return { context, g, fromMain, fromUi, extracted, hashes, codeHash, original, APP_DEFAULTS };
}

/* Convenience: the site's own |corr| transfer weight for a pre/post pair,
 * computed by the original _sessionAssetCorr (main.js) on a fake App
 * holding a single-asset schedule. Mirrors main.js:2081-2084. */
function sessionAssetCorr(platform, preId, postId, config) {
  const fakeApp = {
    sessionAssets:     new Array(10).fill(preId),
    sessionAssetsPost: new Array(10).fill(postId),
    config:            config || Object.assign({}, APP_DEFAULTS.config),
    _pearson:             platform.fromMain._pearson,
    _ensureSessionAssets: platform.fromMain._ensureSessionAssets,
  };
  const signed = platform.fromMain._sessionAssetCorr.call(fakeApp, 1);
  const abs    = Number.isFinite(signed) ? Math.abs(signed) : 0;
  return { signed, abs };
}

module.exports = { loadPlatform, sessionAssetCorr, extractMethod, APP_DEFAULTS, PLATFORM_DIR, ENGINE_FILES };
