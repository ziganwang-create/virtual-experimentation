'use strict';

/* =====================================================================
   run_session_llm.js — one session with language-model traders,
   headless.

   Two arms:

   arm = 'coded'   The platform's own Plan II / III, as coded at commit
                   604ef12: prompts built by js/ai.js (getPlanBeliefs),
                   answers parsed by js/ai.js (parseAction), orders
                   formed by js/agents.js (_translateLLMAction). Nothing
                   in the engine files is edited.

   arm = 'free'    A labelled variant written here, outside the engine
                   files, on one of the three payoff-consistent markets
                   of free_markets.js: a prompt that states the rules of
                   the market, the asset, the payoff, the fundamental
                   value and the trader's own record and nothing else,
                   and an order whose price the model chooses. See
                   freeSystem(), the prompt builder and parseFree().

   What differs from the page in the coded arm (stated in the paper):
     a. The runner waits for all answers of a period before the next
        tick. On the page the engine keeps ticking while answers are in
        flight (engine.js:476-484): traders hold until answers land, an
        answer can land in a later period or round, and a late batch can
        overwrite a newer one. Here every trader acts on the first tick
        of every period on an answer made for that period.
     b. Math.random inside js/ai.js (the spread x, ai.js:1278) is
        replaced by a generator seeded from (session seed, round,
        period), so that the draws can be repeated. The model's answers
        cannot be.
     c. The request goes to the provider's own endpoint. The endpoint
        written in js/ai.js sits behind a browser check that a script
        cannot pass.
     d. The call the engine schedules after the last tick of a session
        (engine.js:216 -> 484), whose answers nobody can use, is not sent.
     e. A request is retried up to 12 times (5 on the page), abandoned
        after 180 seconds, and the number of requests in flight is
        bounded.

   Every request and answer is kept (calls), with token counts.
   ===================================================================== */

const fs   = require('fs');
const path = require('path');
const vm   = require('vm');
const crypto = require('crypto');

const { loadPlatform, PLATFORM_DIR } = require('./engine_loader');
const { runSession } = require('./run_session');
const { makeMarket, MARKETS } = require('./free_markets');

const AI_FILE = path.join(PLATFORM_DIR, 'js', 'ai.js');
const OPENAI_ENDPOINT = 'https://api.openai.com/v1/chat/completions';

/* Transport for real requests: node:https with one keep-alive agent for the process. It returns the few
   fields of a fetch response that the caller uses. An error carries requestSent: false when the request
   had not been written to the socket (connection refused, timed out or reset before the body left), so
   that the caller can tell a request the provider never saw from one whose answer was lost. */
const https = require('https');
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64 });
function httpsPost(url, init, signal) {
  return new Promise((resolve, reject) => {
    let sent = false, done = false;
    const fail = (err) => { if (done) return; done = true; err.requestSent = sent; reject(err); };
    const req = https.request(url, { method: init.method || 'POST', headers: init.headers || {}, agent: httpsAgent }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', fail);
      res.on('end', () => {
        if (done) return; done = true;
        const text = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode || 0;
        resolve({ ok: status >= 200 && status < 300, status, headers: { get: (k) => { const v = res.headers[String(k).toLowerCase()]; return v == null ? null : String(v); } }, text: async () => text });
      });
    });
    req.on('finish', () => { sent = true; });
    req.on('error', fail);
    if (signal) {
      const onAbort = () => { const e = new Error('request abandoned after the time limit'); e.name = 'AbortError'; req.destroy(e); };
      if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
    }
    req.end(init.body);
  });
}

/* A limiter shared by every session of the process: at most `max` requests in flight. */
class Limiter {
  constructor(max) { this.max = max; this.active = 0; this.queue = []; }
  run(fn) {
    return new Promise((resolve, reject) => {
      const go = () => {
        this.active++;
        Promise.resolve().then(fn).then(resolve, reject).finally(() => {
          this.active--;
          const next = this.queue.shift();
          if (next) next();
        });
      };
      if (this.active < this.max) go(); else this.queue.push(go);
    });
  }
}

const tick = () => new Promise((r) => setImmediate(r));

function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

// One identifier for the runner code: the free arm's prompt, parser, order rule and markets live in
// these files. Line endings are normalised so that the identifier does not depend on the checkout.
const RUNNER_HASH = sha256(['run_session_llm.js', 'free_markets.js', 'run_session.js', 'engine_loader.js']
  .map((f) => f + ':' + sha256(fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n'))).join('\n'));

/* ---------------------------------------------------------------------
   The 'free' arm: prompt and parser.
   variant 'lab'   the wording of a laboratory experiment
   variant 'plain' the same rules without the words "laboratory", "experiment" or "participant"
   ------------------------------------------------------------------- */
function freeSystem(T, nOthers, variant, consensus, valueGiven = true) {
  const plain = variant === 'plain';
  const who = plain ? 'traders' : 'participants';
  const one = plain ? 'trader' : 'participant';
  const first = plain ? 'You are a trader in a small market.' : 'You are a participant in a laboratory experiment on asset markets.';
  // The 'consensus' treatment adds one paragraph and changes nothing else (see BRIEF_DEEPSEEK.md).
  const shown = consensus
    ? `\n\nWhat the others think. With every answer each ${one} states a value for a share (see "How to answer"). From the second period of a round on, you are shown the average of the values that five of the other ${who}, drawn at random for you, stated in the period before.`
    : '';
  return `${first}

The market. You and ${nOthers} other ${who} trade shares of one asset for cash. A session has several rounds, and a round has ${T} trading periods. In every period each ${one} may submit one order for one share: an offer to buy at a price of your choice, an offer to sell at a price of your choice, or no order. All ${who} decide at the same time, and the orders are then processed one at a time in random order. A buy order trades at once if its price is at or above the lowest sell offer waiting in the book, and a sell order trades at once if its price is at or below the highest buy offer waiting in the book; the trade takes place at the price of the order that was already waiting. An order that does not trade waits in the book until the end of the period, when all unfilled orders are removed. You cannot pay more cash than you have, and you cannot sell a share you do not have.

Dividends and value. After each period every share pays or costs its holder an amount in cash, as described under "The asset". The description also says what a share is worth after the last period of a round. The fundamental value of a share in a period is what a share held from that period to the end of the round brings on average: the amounts still to be paid or charged, plus what is paid for the share after the last period. ${valueGiven ? 'It is given to you for every period.' : 'Its numbers are not given to you; you can work them out from the description of the asset.'} Every ${one} receives the same information about the asset.

Your goal. Your earnings from a round are the cash you hold when the round ends, including anything you are paid for your shares after the last period. You want your earnings to be as high as possible. At the start of every round your cash and your shares are set back to your starting endowment.${shown}

How to answer. Give your decision in exactly this format and nothing else:
Reason: <two or three sentences>
Value: <the price in cents at which you would be indifferent between buying and selling one share now>
Action: <BUY, SELL or HOLD>
Price: <a whole number of cents; write 0 if you hold>`;
}

function fmt0(x) { return (x == null || !Number.isFinite(x)) ? '-' : x.toFixed(0); }

/* Parse an answer of the free arm. Returns null when no action can be read.
 *   action   BUY | SELL | HOLD
 *   price    number or null
 *   value    number or null (zero is a valid value)
 *   usable   true when the answer can be turned into a decision: HOLD, or BUY/SELL with a price >= 1
 * A label counts only at the start of a line (markdown marks before or around it are allowed), and
 * the last such line wins, so that a number quoted inside the Reason is not taken for the answer.
 * Thousands separators and a leading "~" or "$" are tolerated. */
const NUM = '(-?\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|-?\\d+(?:\\.\\d+)?)';
const lineLabel = (name) => '^[ \\t>*_#-]*' + name + '[ \\t*_]*:[ \\t*_]*';
function lastMatch(raw, source) {
  const re = new RegExp(source, 'gim');
  let m, last = null;
  while ((m = re.exec(raw)) !== null) { last = m; if (m.index === re.lastIndex) re.lastIndex++; }
  return last;
}
function parseFree(raw) {
  if (typeof raw !== 'string') return null;
  const a = lastMatch(raw, lineLabel('Action') + '(BUY|SELL|HOLD)\\b');
  if (!a) return null;
  const action = a[1].toUpperCase();
  const grab = (name) => {
    const m = lastMatch(raw, lineLabel(name) + '[~≈$]?[ \\t]*' + NUM);
    if (!m) return null;
    const x = parseFloat(m[1].replace(/,/g, ''));
    return Number.isFinite(x) ? x : null;
  };
  const price = grab('Price');
  const value = grab('Value');
  const rm = raw.match(/Reason\**\s*:\s*\**\s*(.+?)(?=\n\s*\**\s*Value|\n\s*\**\s*Action|\n*$)/is);
  const usable = action === 'HOLD' || (price != null && price >= 1);
  return { action, price, value, usable, reason: rm ? rm[1].trim() : '' };
}

/* ---------------------------------------------------------------------
   runSessionLLM(config, llm, shared) -> Promise<result>

   config   the fields of run_session.js (seed, preAsset, N, R, r, srr, T, ...)
   llm      { plan: 'II'|'III', arm: 'coded'|'free', model, apiKey,
              market? ('falling'|'flat'|'rising'; free arm only, default 'falling'),
              promptVariant? ('lab'|'plain'; free arm only, default 'lab'),
              consensus? (true: each trader is shown the average of the values the others stated in
                          the period before; free arm only, default false),
              valueGiven? (false: the trader is told the rules and not the numbers of the fundamental
                          value; free arm only, default true),
              provider? ('openai' default | 'deepseek'; selects the platform's provider entry),
              extraBody? (object merged into the request body),
              endpoint?, temperature? (undefined = as coded, 0.4; null = not sent),
              maxTokens? (undefined = as coded, 1024), maxRetries?,
              mock? (function(system, user) -> string; no network) }
   shared   { limiter } (optional)
   ------------------------------------------------------------------- */
async function runSessionLLM(userConfig, llm, shared = {}) {
  if (llm.plan !== 'II' && llm.plan !== 'III') throw new Error('plan must be II or III');
  if (llm.arm !== 'coded' && llm.arm !== 'free') throw new Error('arm must be coded or free');
  const free = llm.arm === 'free';
  const marketKind = free ? (llm.market || 'falling') : null;
  const variant = free ? (llm.promptVariant || 'lab') : null;
  if (free && !MARKETS.includes(marketKind)) throw new Error('market must be one of ' + MARKETS.join(', '));
  if (free && variant !== 'lab' && variant !== 'plain') throw new Error('promptVariant must be lab or plain');
  const consensus = free && llm.consensus === true;
  const valueGiven = !(free && llm.valueGiven === false);
  if (llm.valueGiven === false && !free) throw new Error('valueGiven is an option of the free arm');
  if (llm.consensus && !free) throw new Error('consensus is a treatment of the free arm');
  const provider = llm.provider || 'openai';
  if (provider !== 'openai' && provider !== 'deepseek') throw new Error('provider must be openai or deepseek');
  // The free arm states the payoff rule and needs an asset whose fundamental value is the value of a
  // share under that rule: the three markets of free_markets.js. The configuration's asset is
  // Linear Declining (the falling market is that asset; the other two replace it).
  if (free && ((userConfig.preAsset || 'linearDeclining') !== 'linearDeclining' || (userConfig.postAsset && userConfig.postAsset !== 'linearDeclining'))) {
    throw new Error('the free arm takes its asset from llm.market; leave preAsset at linearDeclining');
  }
  if (!llm.mock && !llm.apiKey) throw new Error('apiKey missing');
  const limiter = shared.limiter || new Limiter(llm.maxInFlight || 16);

  // One vm context per session: sessions run concurrently in one process,
  // and the engine keeps module-level state (order ids, ExperienceConfig).
  const P = loadPlatform({ guardMathRandom: false });
  const ctxVm = P.context;
  const aiSrc = fs.readFileSync(AI_FILE);
  P.hashes['js/ai.js'] = sha256(aiSrc);
  const codeHashLLM = sha256(Object.keys(P.hashes).sort().map((k) => k + ':' + P.hashes[k]).join('\n'));
  const mk = free ? makeMarket(marketKind, P.g.getAssetType('linearDeclining')) : null;

  /* ---- what the context needs for ai.js ---- */
  const usageByPrompt = new Map();
  const totals = { requests: 0, httpErrors: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, reasoningTokens: 0, reasoningContent: 0, refusedByCap: 0 };
  const servedModels = {}, fingerprints = {};
  // A budget shared by every session of a batch (optional): { cap, spent, reserved, refused, priceIn,
  // priceCached, priceOut, onSpend(usd) }, prices in dollars per million tokens. A request is not sent
  // when what has been spent, what the requests in flight could cost at most, and what this request
  // could cost at most would together pass the cap. A request whose fate is unknown (time-out, network
  // error) is counted at its worst case.
  const budget = shared.budget || null;
  const costOfUsage = (u) => {
    const hit = (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || u.prompt_cache_hit_tokens || u.cached_tokens || 0;
    const fresh = Math.max(0, (u.prompt_tokens || 0) - hit);
    return (fresh * budget.priceIn + hit * budget.priceCached + (u.completion_tokens || 0) * budget.priceOut) / 1e6;
  };
  const statusCounts = {};
  const dropTemperature = llm.temperature === null;
  ctxVm.setTimeout   = setTimeout;
  ctxVm.clearTimeout = clearTimeout;
  ctxVm.fetch = (url, init) => limiter.run(async () => {
    let body = init && init.body;
    let userPrompt = null;
    try {
      const j = JSON.parse(body);
      userPrompt = j.messages && j.messages[1] && j.messages[1].content;
      if (dropTemperature && 'temperature' in j) { delete j.temperature; body = JSON.stringify(j); }
      if (typeof llm.onRequest === 'function') llm.onRequest(String(url), j);   // for tests: address and body as sent
    } catch (e) { /* leave the body as it is */ }
    let worst = 0;
    if (budget) {
      let chars = body ? body.length : 0, maxOut = 1024;
      try { const jb = JSON.parse(body); chars = jb.messages.reduce((x, m) => x + String(m.content).length, 0); maxOut = jb.max_tokens || jb.max_completion_tokens || maxOut; } catch (e) { /* keep the defaults */ }
      worst = (Math.ceil(chars / 2) * budget.priceIn + maxOut * budget.priceOut) / 1e6;
      if (!(budget.spent + budget.reserved + worst <= budget.cap)) {
        budget.refused++; totals.refusedByCap++;
        const err = new Error('spend cap reached: request not sent');
        err.status = 402;               // not retried by ai.js
        throw err;
      }
      budget.reserved += worst;
    }
    const settle = (usd) => { if (budget) { budget.reserved -= worst; budget.spent += usd; if (usd > 0 && typeof budget.onSpend === 'function') budget.onSpend(usd); worst = 0; } };
    totals.requests++;
    if (llm.mock) {
      const j = JSON.parse(body);
      const text = await llm.mock(j.messages[0].content, j.messages[1].content);
      const usage = { prompt_tokens: Math.ceil((j.messages[0].content.length + j.messages[1].content.length) / 4), completion_tokens: Math.ceil(text.length / 4) };
      totals.promptTokens += usage.prompt_tokens; totals.completionTokens += usage.completion_tokens;
      if (userPrompt) usageByPrompt.set(userPrompt, usage);
      settle(budget ? costOfUsage(usage) : 0);
      return {
        ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ choices: [{ message: { content: text } }], usage }),
        text: async () => text,
      };
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), llm.timeoutMs || 180000);
    let settled = false;
    try {
      const res = await httpsPost(url, Object.assign({}, init, { body }), ac.signal);
      statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
      if (!res.ok) { totals.httpErrors++; settle(0); settled = true; return res; }
      const text = await res.text();
      let j = null;
      try { j = JSON.parse(text); } catch (e) { /* handled by the caller */ }
      { const w = worst; settle(budget ? (j && j.usage ? costOfUsage(j.usage) : w) : 0); settled = true; }
      if (j) {
        if (j.model) servedModels[j.model] = (servedModels[j.model] || 0) + 1;
        if (j.system_fingerprint) fingerprints[j.system_fingerprint] = (fingerprints[j.system_fingerprint] || 0) + 1;
        const msg = j.choices && j.choices[0] && j.choices[0].message;
        if (msg && typeof msg.reasoning_content === 'string' && msg.reasoning_content.length) totals.reasoningContent++;
      }
      if (j && j.usage) {
        const u = j.usage;
        // OpenAI reports cached prompt tokens under prompt_tokens_details, DeepSeek also as prompt_cache_hit_tokens
        const cached = (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || u.prompt_cache_hit_tokens || 0;
        const reasoning = (u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens) || 0;
        totals.promptTokens += u.prompt_tokens || 0;
        totals.cachedTokens += cached;
        totals.completionTokens += u.completion_tokens || 0;
        totals.reasoningTokens += reasoning;
        if (userPrompt) usageByPrompt.set(userPrompt, { prompt_tokens: u.prompt_tokens, cached_tokens: cached, completion_tokens: u.completion_tokens, reasoning_tokens: reasoning, served_model: j.model, finish: j.choices && j.choices[0] && j.choices[0].finish_reason });
      }
      return {
        ok: true, status: res.status, headers: res.headers,
        json: async () => { if (!j) throw new Error('response is not JSON'); return j; },
        text: async () => text,
      };
    } catch (e) {
      // never written to the socket: the provider did not see it, nothing to pay; sent with its fate
      // unknown: counted at the worst case
      if (!settled) { const w = (e && e.requestSent === false) ? 0 : worst; settle(w); settled = true; }
      if (e && e.requestSent === false) totals.notSent = (totals.notSent || 0) + 1;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  });
  vm.runInContext(aiSrc.toString('utf8'), ctxVm, { filename: AI_FILE });
  const AI = vm.runInContext('AI', ctxVm);

  const aiConfig = {
    provider,
    apiKey:   llm.mock ? 'mock' : llm.apiKey,
    // openai: the provider's own address in place of the platform's proxy; deepseek: the platform's entry
    endpoint: llm.endpoint || (provider === 'openai' ? OPENAI_ENDPOINT : AI.getDefaultEndpoint(provider)),
    model:    llm.model,
    maxRetries: Number.isFinite(llm.maxRetries) ? llm.maxRetries : 12,
  };
  if (llm.extraBody && typeof llm.extraBody === 'object') aiConfig.extraBody = llm.extraBody;
  if (llm.temperature != null) aiConfig.temperature = llm.temperature;
  if (llm.maxTokens != null)   aiConfig.maxTokens   = llm.maxTokens;

  const calls = [];        // one record per request for an action
  const roundEnd = {};     // round -> { id: { cash, inventory } }, taken before the reset
  const roundExp = {};     // round -> { id: rounds played before this round }
  let systemPromptSeen = null;

  const asyncRun = async (S) => {
    const { engine, market, ctx, g, config, cfg, logger } = S;
    const T = config.periods, TPP = config.ticksPerPeriod, R = config.roundsPerSession;
    ctx.plan = llm.plan;
    ctx.aiConfig = aiConfig;
    logger.logLLMCall = function () {};   // the runner keeps its own record

    // Positions at the end of each round, before the engine resets them.
    engine.onRoundEnd = (round) => {
      const snap = {};
      for (const id of Object.keys(engine.agents)) {
        const a = engine.agents[id];
        snap[a.id] = { cash: a.cash, inventory: a.inventory };
      }
      roundEnd[round] = snap;
    };

    // Record every model call made through AI.call.
    const origCall = AI.call;
    const recByPrompt = new Map();
    let batchInfo = null;
    AI.call = async function (cfgAi, system, prompt) {
      const info = batchInfo;
      const m = /agent_(\d+)/.exec(prompt) || /You are (?:participant|trader) (\d+)\b/.exec(prompt);
      const agentId = m ? +m[1] : null;
      const rec = { round: info.round, period: info.period, agentId, exp: agentId != null ? info.exp[agentId] : null, user: prompt, t0: Date.now() };
      recByPrompt.set(prompt, rec);
      if (systemPromptSeen == null) systemPromptSeen = system;
      try {
        const raw = await origCall.call(this, cfgAi, system, prompt);
        rec.ms = Date.now() - rec.t0; rec.response = raw;
        return raw;
      } catch (err) {
        rec.ms = Date.now() - rec.t0; rec.error = String(err && err.message || err).slice(0, 400);
        rec.status = err && err.status; rec.attempts = err && err.attempts;
        throw err;
      } finally {
        const u = usageByPrompt.get(prompt);
        if (u) { rec.usage = u; usageByPrompt.delete(prompt); }
        delete rec.t0;
        calls.push(rec);
      }
    };

    /* ---- the 'free' arm replaces the prompt builder and the order rule ---- */
    if (free) {
      const K = mk.buyBack(T);
      // Values stated in each period, by round, period and trader: the source of the consensus line.
      // Only values that count in the outcomes enter (a usable answer with a value of zero or more).
      const statedValues = {};
      // The number of the consensus line: the mean of the values that five of the other traders, drawn
      // at random, stated in the period before (all of them if fewer than five stated one), rounded to
      // a whole cent. The draw is seeded by session, round, period and trader and does not depend on
      // any answer. It is computed in every free-arm session; under the consensus treatment it is
      // shown, otherwise it is only stored (the placebo of the analysis).
      const K_SUBSET = 5;
      const drawConsensus = (round, prevPeriod, selfId, fvPrev, scale) => {
        const m = statedValues[round] && statedValues[round][prevPeriod];
        if (!m) return null;
        const ids = Object.keys(m).map(Number).filter((id) => id !== selfId && Number.isFinite(m[id])).sort((x, y) => x - y);
        if (!ids.length) return null;
        const rnd = g.makeRNG(((cfg.seed >>> 0) ^ Math.imul(round, 0x9E3779B1) ^ Math.imul(prevPeriod, 0x85EBCA6B) ^ Math.imul(selfId + 1, 0xC2B2AE35) ^ 0xC0115E15) >>> 0);
        for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = ids[i]; ids[i] = ids[j]; ids[j] = t; }
        const pick = ids.slice(0, K_SUBSET).sort((x, y) => x - y);
        const vals = pick.map((id) => m[id]);
        const mean = vals.reduce((x, y) => x + y, 0) / vals.length;
        return { ids: pick, n: vals.length, mean, shown: Math.round(mean), far: vals.filter((x) => Math.abs(x - fvPrev) > 0.25 * scale).length };
      };
      AI.getPlanBeliefs = async function (agents, mkt, conf, aiCfg) {
        const list = Object.values(agents).filter((a) => a && a.type === 'utility');
        const system = freeSystem(conf.periods, list.length - 1, variant, consensus, valueGiven);
        const round = mkt.round, periodNow = mkt.period;
        const fvAt = (p) => mkt.fundamentalValue(p);
        const lastTradeOf = (r, p) => {
          let last = null;
          for (const t of mkt.trades) if (t.round === r && t.period === p) last = t.price;
          return last;
        };
        const fvTable = [];
        let fvSum = 0;
        for (let p = 1; p <= conf.periods; p++) { fvTable.push(`p${p} ${fmt0(fvAt(p))}`); fvSum += fvAt(p); }
        const fvScale = fvSum / conf.periods;
        const soFar = [], divs = [];
        for (let p = 1; p < periodNow; p++) soFar.push(`p${p} ${fmt0(lastTradeOf(round, p))}`);
        for (const d of mkt.dividendHistory) if (d.round === round && d.period < periodNow) divs.push(`p${d.period} ${fmt0(d.value)}`);
        const label = variant === 'plain' ? 'trader' : 'participant';
        const tasks = list.map(async (a) => {
          const exp = a.roundsPlayed | 0;
          const L = [];
          L.push(`You are ${label} ${a.id}.`, '');
          L.push(`Round ${round} of ${conf.roundsPerSession || 1}, period ${periodNow} of ${conf.periods}.`, '');
          L.push('The asset');
          L.push(`- After each of the ${conf.periods} periods of a round a share brings its holder ${mk.dividendText}.`);
          L.push(`- ${mk.endText(conf.periods)}`);
          if (valueGiven) {
            L.push(`- Fundamental value of a share in each period of this round: ${fvTable.join(', ')}.`);
            L.push(`- Fundamental value in this period: ${fmt0(fvAt(periodNow))}.`, '');
          } else {
            L.push('');
          }
          L.push('Your position');
          L.push(`- Cash: ${Math.floor(a.cash)} cents. Shares: ${a.inventory}.`, '');
          L.push('This round so far');
          if (soFar.length) {
            L.push(`- Price of the last trade in each period (- means no trade): ${soFar.join(', ')}.`);
            L.push(`- Amount paid (or, if negative, charged) per share after each period: ${divs.join(', ')}.`);
            const mine = [];
            for (const t of mkt.trades) {
              if (t.round !== round) continue;
              if (t.buyerId === a.id) mine.push(`bought 1 at ${fmt0(t.price)} in p${t.period}`);
              else if (t.sellerId === a.id) mine.push(`sold 1 at ${fmt0(t.price)} in p${t.period}`);
            }
            L.push(`- Your own trades: ${mine.length ? mine.join('; ') : 'none'}.`);
          } else {
            L.push('- No period has been played yet in this round.');
          }
          const cons = periodNow > 1 ? drawConsensus(round, periodNow - 1, a.id, fvAt(periodNow - 1), fvScale) : null;
          if (consensus && periodNow > 1) {
            const whoPl = variant === 'plain' ? 'traders' : 'participants';
            L.push(cons
              ? `- Average of the values that ${cons.n === K_SUBSET ? 'five' : cons.n} of the other ${whoPl}, drawn at random, stated in period ${periodNow - 1}: ${cons.shown} cents.`
              : `- No average is available for period ${periodNow - 1}.`);
          }
          // what is kept with the call: whether the line was shown, the number, and what it was made of
          const consRec = periodNow > 1 ? (cons ? { shown: consensus, value: cons.shown, mean: cons.mean, n: cons.n, ids: cons.ids, far: cons.far } : { shown: consensus, value: null, n: 0 }) : null;
          L.push('- The order book is empty at the start of every period.', '');
          L.push('Your earlier rounds in this market');
          if (exp <= 0) {
            L.push('- None. This is your first round.');
          } else {
            for (let r = Math.max(1, round - exp); r <= round - 1; r++) {
              const prices = [];
              for (let p = 1; p <= conf.periods; p++) prices.push(`p${p} ${fmt0(lastTradeOf(r, p))}`);
              L.push(`- Round ${r}: price of the last trade in each period: ${prices.join(', ')}.`);
              const e = roundEnd[r] && roundEnd[r][a.id];
              if (e) {
                const earn = Math.round(e.cash + K * e.inventory);
                L.push(K > 0
                  ? `  Your earnings in that round: ${earn} cents (${Math.round(e.cash)} cents in cash plus ${e.inventory} shares bought back at ${K} cents each). You had started it with ${Math.round(a.initialCash)} cents and ${a.initialInventory} shares.`
                  : `  Your earnings in that round, the cash you held at its end: ${earn} cents. You had started it with ${Math.round(a.initialCash)} cents and ${a.initialInventory} shares, and you held ${e.inventory} shares at its end.`);
              }
            }
          }
          const user = L.join('\n');
          a.lastLLMPrompt = { system, user, plan: llm.plan, ts: Date.now() };
          try {
            const raw = await AI.call(aiCfg, system, user);
            a.lastLLMResponse = raw;
            const parsed = parseFree(raw);
            const c = recByPrompt.get(user);
            if (c) { c.parsed = parsed; c.consensus = consRec; }
            if (parsed && parsed.usable && Number.isFinite(parsed.value) && parsed.value >= 0) {
              ((statedValues[round] = statedValues[round] || {})[periodNow] = statedValues[round][periodNow] || {})[a.id] = parsed.value;
            }
            // An answer without an action, or a BUY/SELL without a price, is no decision: the trader
            // holds, and the answer is counted as unusable (not as a choice to hold).
            if (!parsed || !parsed.usable) return null;
            return { id: a.id, entry: { free: true, action: parsed.action, price: parsed.price, value: parsed.value, reason: parsed.reason } };
          } catch (err) {
            a.lastLLMResponse = '[error] ' + (err.message || err);
            const c = recByPrompt.get(user);
            if (c) c.consensus = consRec;
            return null;
          }
        });
        const results = await Promise.all(tasks);
        const out = {};
        for (const r of results) if (r) out[r.id] = r.entry;
        return out;
      };
      // Order rule of the free arm. Installed on this session's own context.
      const UA = g.UtilityAgent;
      UA.prototype.decide = function (mkt, rng, c) {
        this.subjectiveValuation = null; this.reportedValuation = null; this._lastBelief = null;
        const e = c && c.llmActions && c.llmActions[this.id];
        if (!e) return { type: 'hold', passive: false, reasoning: { ruleUsed: 'awaiting_llm', triggerCondition: 'no answer for this period' } };
        delete c.llmActions[this.id];
        const reasoning = { ruleUsed: 'llm_free_limit', triggerCondition: `model chose ${e.action} at ${e.price}`, llmReason: e.reason || '' };
        const p = Number.isFinite(e.price) ? Math.round(e.price) : null;
        if (e.action === 'BUY' && p != null && p >= 1 && this.cash >= p) return { type: 'bid', price: p, quantity: 1, passive: true, reasoning };
        if (e.action === 'SELL' && p != null && p >= 1 && this.inventory >= 1) return { type: 'ask', price: p, quantity: 1, passive: true, reasoning };
        if (e.action === 'HOLD') return { type: 'hold', passive: false, reasoning };
        reasoning.ruleUsed = 'llm_action_invalid';
        return { type: 'hold', passive: false, reasoning };
      };
    }

    /* ---- wait for each period's answers before stepping on ---- */
    const builder = AI.getPlanBeliefs;
    let pending = null;
    AI.getPlanBeliefs = function (...args) {
      if (engine.isFinished()) return Promise.resolve({});          // difference d
      const mkt = args[1];
      const exp = {};
      for (const a of Object.values(args[0])) if (a) exp[a.id] = a.roundsPlayed | 0;
      batchInfo = { round: mkt.round, period: mkt.period, exp };
      if (!roundExp[mkt.round]) roundExp[mkt.round] = exp;
      // difference b: seeded draws for this batch
      const rnd = g.makeRNG(((cfg.seed >>> 0) ^ Math.imul(mkt.round, 0x9E3779B1) ^ Math.imul(mkt.period, 0x85EBCA6B) ^ 0x5EED1234) >>> 0);
      ctxVm.__rnd = rnd;
      vm.runInContext('Math.random = __rnd;', ctxVm);
      const p = builder.apply(this, args);
      pending = p;
      return p;
    };
    const drain = async () => {
      await tick();                       // lets the engine's microtask call getPlanBeliefs
      if (pending) {
        const p = pending; pending = null;
        try { await p; } catch (e) { /* the engine logs and goes on */ }
        await tick();                     // lets the engine write ctx.llmActions
      }
    };

    // Count what the traders did, tick by tick, and keep the price of every order as submitted
    // (the coded menu re-prices an order against the book at the moment the trader acts, so this
    // can differ from the price shown in the prompt).
    const actionCounts = {};
    const quotes = {};       // round|period -> { bid: best submitted bid, ask: best submitted ask }
    for (let r = 1; r <= R; r++) actionCounts[r] = { bid: 0, ask: 0, hold_llm: 0, awaiting: 0, invalid: 0, bidDev: 0, askDev: 0 };
    const origLogTrace = logger.logTrace;
    logger.logTrace = function (trace) {
      const c = actionCounts[market.round];
      const rule = trace.reasoning && trace.reasoning.ruleUsed;
      const fvNow = market.fundamentalValue();
      const price = trace.decision.price;
      const dev = (price != null && fvNow > 0) ? (price - fvNow) / fvNow : null;
      if (rule === 'awaiting_llm') c.awaiting++;
      else if (rule === 'llm_action_invalid') c.invalid++;
      else if (trace.decision.type === 'bid' || trace.decision.type === 'ask') {
        const side = trace.decision.type;
        c[side]++;
        if (dev != null) c[side + 'Dev'] += dev;
        const key = market.round + '|' + market.period;
        const q = quotes[key] || (quotes[key] = { bid: null, ask: null });
        if (side === 'bid') q.bid = q.bid == null ? price : Math.max(q.bid, price);
        else q.ask = q.ask == null ? price : Math.min(q.ask, price);
      } else c.hold_llm++;
      return origLogTrace.call(this, trace);
    };
    S.actionCounts = actionCounts;
    S.quotes = quotes;

    engine._schedulePlanLLM();            // as Engine.start() does (engine.js:63)
    await drain();
    while (!engine.isFinished()) {
      engine.step();
      if (market.tick % TPP === 0) await drain();
    }
    asyncRun.state = S;
  };

  const cfgRun = Object.assign({}, userConfig, { lean: true });
  const opts = { platform: P, asyncRun, keepMarket: true };
  if (free && marketKind !== 'falling') opts.assetOverride = () => mk.asset;
  const res = await runSession(cfgRun, opts);
  const S = asyncRun.state;
  const market = res.market;
  const R = res.config.R, T = res.config.T;

  /* ---- what the model said, by round ---- */
  const fvOf = {}, meanFV = {};
  for (const x of res.periods) { fvOf[x.round + '|' + x.period] = x.fv; meanFV[x.round] = (meanFV[x.round] || 0) + x.fv / T; }
  const grp = () => ({ n: 0, dev: 0, abs: 0, rd: 0, absRd: 0, exact: 0, far: 0 });
  const byRound = {};
  for (let r = 1; r <= R; r++) byRound[r] = { calls: 0, answered: 0, errors: 0, noParse: 0, incomplete: 0, valueMissing: 0, truncated: 0, acts: {}, all: grp(), nov: grp(), vet: grp(), bidRd: 0, bidN: 0, askRd: 0, askN: 0 };
  // d: stated value minus fundamental value, in cents; scale: mean fundamental value of the round
  const addValue = (gobj, d, fv, scale) => {
    gobj.n++; gobj.dev += d / fv; gobj.abs += Math.abs(d) / fv; gobj.rd += d / scale; gobj.absRd += Math.abs(d) / scale;
    if (Math.abs(d) <= 0.01 * scale) gobj.exact++;
    if (Math.abs(d) > 0.25 * scale) gobj.far++;
  };
  const periodRatios = {};   // round|period -> (stated value - fundamental value) / mean value, one per trader
  const periodValue = {};
  for (const c of calls) {
    const b = byRound[c.round];
    if (!b) continue;
    b.calls++;
    if (c.usage && c.usage.finish === 'length') b.truncated++;
    if (c.error) { b.errors++; continue; }
    b.answered++;
    let action = null, price = null, value = null;
    if (free) {
      const p = c.parsed === undefined ? parseFree(c.response) : c.parsed;
      if (!p) { b.noParse++; continue; }
      if (!p.usable) { b.incomplete++; c.action = 'INCOMPLETE'; continue; }
      action = p.action; price = p.price; value = p.value;
      if (value == null) b.valueMissing++;
    } else {
      const p = AI.parseAction(c.response);
      if (!p) { b.noParse++; continue; }
      action = p.action;
    }
    c.action = action;
    b.acts[action] = (b.acts[action] || 0) + 1;
    const key = c.round + '|' + c.period;
    const fvP = fvOf[key], scale = meanFV[c.round];
    if (free && fvP > 0) {
      const nov = (c.exp | 0) === 0;
      if (Number.isFinite(value) && value >= 0) {       // a stated value of zero is kept
        addValue(b.all, value - fvP, fvP, scale);
        addValue(nov ? b.nov : b.vet, value - fvP, fvP, scale);
        (periodRatios[key] || (periodRatios[key] = [])).push((value - fvP) / scale);
        const pv = periodValue[key] || (periodValue[key] = { nov: 0, nNov: 0, vet: 0, nVet: 0 });
        if (nov) { pv.nov += value; pv.nNov++; } else { pv.vet += value; pv.nVet++; }
      }
      if (action === 'BUY' && Number.isFinite(price) && price >= 1) { b.bidRd += (price - fvP) / scale; b.bidN++; }
      if (action === 'SELL' && Number.isFinite(price) && price >= 1) { b.askRd += (price - fvP) / scale; b.askN++; }
    }
  }
  const div = (a, b) => (b > 0 ? a / b : null);
  for (const row of res.rounds) {
    const b = byRound[row.round], ac = S.actionCounts[row.round];
    const exps = Object.values(roundExp[row.round] || {});
    row.shareNovice = exps.length ? exps.filter((k) => k === 0).length / exps.length : null;
    // dispersion of stated values across traders within a period, averaged over the periods of the round
    let dispSum = 0, dispN = 0, midSum = 0, midN = 0, onlyBid = 0, onlyAsk = 0, noQuote = 0;
    for (let p = 1; p <= T; p++) {
      const key = row.round + '|' + p;
      const xs = periodRatios[key];
      if (xs && xs.length >= 2) {
        const m = xs.reduce((s, x) => s + x, 0) / xs.length;
        dispSum += Math.sqrt(xs.reduce((s, x) => s + (x - m) * (x - m), 0) / (xs.length - 1));
        dispN++;
      }
      const q = S.quotes[key];
      if (q && q.bid != null && q.ask != null) { midSum += ((q.bid + q.ask) / 2 - fvOf[key]) / meanFV[row.round]; midN++; }
      else if (q && q.bid != null) onlyBid++;
      else if (q && q.ask != null) onlyAsk++;
      else noQuote++;
    }
    Object.assign(row, {
      plan: llm.plan, arm: llm.arm, model: llm.model, market: marketKind, promptVariant: variant, consensus: consensus ? 1 : 0, valueGiven: valueGiven ? 1 : 0,
      llmCalls: b.calls, llmAnswered: b.answered, llmErrors: b.errors, llmNoParse: b.noParse, llmIncomplete: b.incomplete,
      // requests that gave no decision: no answer, no action in the answer, or an order without a price
      llmUnusable: b.errors + b.noParse + b.incomplete, llmValueMissing: b.valueMissing, llmTruncated: b.truncated,
      actBuyNow: b.acts.BUY_NOW || 0, actSellNow: b.acts.SELL_NOW || 0, actBid: b.acts.BID || 0, actAsk1: b.acts.ASK_1 || 0,
      actBuy: b.acts.BUY || 0, actSell: b.acts.SELL || 0, actHold: b.acts.HOLD || 0,
      ordersBid: ac.bid, ordersAsk: ac.ask, ordersInvalid: ac.invalid,
      orderBidGap: div(ac.bidDev, ac.bid), orderAskGap: div(ac.askDev, ac.ask),
      // best submitted bid and ask of a period: their midpoint against the value, over periods with both
      quoteMidRD: div(midSum, midN), periodsBothQuotes: midN, periodsOnlyBid: onlyBid, periodsOnlyAsk: onlyAsk, periodsNoQuote: noQuote,
      // stated values: valueRD and valueAbsRD divide by the mean fundamental value of the round, as RD does;
      // valueGap divides each difference by the fundamental value of its own period
      valueRD: div(b.all.rd, b.all.n), valueAbsRD: div(b.all.absRd, b.all.n), valueGap: div(b.all.dev, b.all.n),
      valueShareExact: div(b.all.exact, b.all.n), valueShareFar: div(b.all.far, b.all.n), nValue: b.all.n,
      valueRDNovice: div(b.nov.rd, b.nov.n), valueAbsRDNovice: div(b.nov.absRd, b.nov.n), valueShareFarNovice: div(b.nov.far, b.nov.n), nValueNovice: b.nov.n,
      valueRDVet: div(b.vet.rd, b.vet.n), valueAbsRDVet: div(b.vet.absRd, b.vet.n), valueShareFarVet: div(b.vet.far, b.vet.n), nValueVet: b.vet.n,
      valueDispersion: div(dispSum, dispN),
      bidRD: div(b.bidRd, b.bidN), askRD: div(b.askRd, b.askN),
    });
  }
  for (const row of res.periods) {
    const pv = periodValue[row.round + '|' + row.period];
    row.valueMeanNovice = pv ? div(pv.nov, pv.nNov) : null;
    row.nValueNovice    = pv ? pv.nNov : 0;
    row.valueMeanVet    = pv ? div(pv.vet, pv.nVet) : null;
    row.nValueVet       = pv ? pv.nVet : 0;
    const q = S.quotes[row.round + '|' + row.period];
    row.bestBid = q ? q.bid : null;
    row.bestAsk = q ? q.ask : null;
  }
  // Each trade, with the side that was waiting in the book (the older order).
  const trades = market.trades.map((t) => ({ round: t.round, period: t.period, tick: t.timestamp, price: t.price, buyer: t.buyerId, seller: t.sellerId, resting: t.bidOrderId < t.askOrderId ? 'bid' : 'ask' }));
  for (const row of res.rounds) {
    const tr = trades.filter((t) => t.round === row.round);
    row.tradesRestingBid = tr.filter((t) => t.resting === 'bid').length;
    row.tradesRestingAsk = tr.filter((t) => t.resting === 'ask').length;
  }

  res.meta.codeHashLLM = codeHashLLM;
  res.meta.aiFileHash  = P.hashes['js/ai.js'];
  res.meta.runnerHash  = RUNNER_HASH;
  res.meta.llm = { plan: llm.plan, arm: llm.arm, market: marketKind, promptVariant: variant, consensus, valueGiven, provider, extraBody: aiConfig.extraBody || AI.getProvider(provider).extraBody || null, model: llm.model, endpoint: llm.mock ? 'mock' : aiConfig.endpoint, temperature: llm.temperature === null ? 'not sent' : (llm.temperature != null ? llm.temperature : 'as coded (0.4)'), maxTokens: llm.maxTokens != null ? llm.maxTokens : 'as coded (1024)', maxRetries: aiConfig.maxRetries, buyBack: free ? mk.buyBack(T) : null };
  res.meta.usage = Object.assign({}, totals, { statusCounts, servedModels, fingerprints });
  delete res.market; delete res.logger; delete res.engine;
  return { config: res.config, meta: res.meta, rounds: res.rounds, periods: res.periods, trades, system: systemPromptSeen, calls };
}

module.exports = { runSessionLLM, Limiter, parseFree, freeSystem, OPENAI_ENDPOINT, RUNNER_HASH };
