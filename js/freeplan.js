'use strict';

/* =====================================================================
   freeplan.js — Plan IV: language-model traders who state a value for a
   share and set the price of their own order, on three markets whose
   fundamental value is the value of what a share pays.

   This is the page's version of the "free" arm of
   replication/run_session_llm.js, which ran the sessions of Section 7
   of the paper. The prompt, the parser, the order rule, the three
   markets and the consensus line are the same text and the same rules;
   replication/validate_planiv.js runs the page and the runner on the
   same seed with the same stand-in model and compares every prompt,
   every trade and every price.

   Nothing in the engine files is edited. The module is loaded after
   main.js and works by wrapping, and it passes every call through
   unchanged unless the plan is IV:

     App._setPlan, App._syncPlanButtons   a fourth plan button
     App._assetForSession / _postAsset…   the market chosen in the panel
     App.rebuild                          attaches the plan's state to the session
     App.start, App.exportBatch           key, spending cap, no ten-session auto-run
     App._snapshotSession                 keeps the session's record
     Engine.prototype._schedulePlanLLM    marks a period's answers as pending
     Engine.prototype.step, _loop         wait while they are pending
     AI.getPlanBeliefs                    the prompt of this plan
     UtilityAgent.prototype.decide        the order rule of this plan
     UI._renderFvFormula                  the value rule shown above the price chart
     window.fetch                         reads token counts from the answers

   What differs from Plans II and III as the page runs them: the engine
   waits for all answers of a period before the next tick, so every
   trader acts on the first tick of a period on an answer made for that
   period (on the page, Plans II and III keep ticking while answers are
   in flight). The call the engine schedules after the last tick of a
   session, whose answers nobody can use, is not sent.

   Under Plan IV the engine's own plan field is 'III' (its language-model
   branch); App.plan is 'IV'.
   ===================================================================== */

const FreePlan = (() => {
  const MARKETS = ['falling', 'flat', 'rising'];
  const K_SUBSET = 5;

  /* ---- the three markets (as replication/free_markets.js) ----------- */
  const marketCache = {};
  function makeMarket(kind) {
    if (marketCache[kind]) return marketCache[kind];
    let m;
    if (kind === 'falling') {
      // the platform's own object, so that this market is Linear Declining exactly as coded
      m = { asset: getAssetType('linearDeclining'), buyBack: () => 0, kind,
        dividendText: 'a dividend of 10 cents with probability one half and of 0 cents with probability one half, 5 cents on average',
        endText: (T) => `After period ${T} a share pays nothing more and has no value.` };
    } else if (kind === 'flat') {
      const asset = {
        id: 'freeFlat', label: 'Flat (buy-back)', shortLabel: 'FF', description: 'dividend +5/-5, buy-back 50, FV = 50',
        init(config) {
          const T = config.periods;
          const fv = new Array(T + 2).fill(50);
          fv[0] = 0;
          return { fv, expectedDividend: 0, terminalValue: 50 };
        },
        fundamentalValue(period, state) { return state.fv[period]; },
        modelBasedFV(period, state) { return state.fv[period]; },
        heuristicParts() { return { anchor: 50, dividendSignal: 50, narrative: 0 }; },
        drawDividend(period, state, rng) { return rng() < 0.5 ? 5 : -5; },
      };
      m = { asset, buyBack: () => 50, kind,
        dividendText: 'a dividend of 5 cents with probability one half and a charge of 5 cents with probability one half (a charge is taken from your cash), 0 cents on average',
        endText: (T) => `After period ${T} every share is bought back from its holder for 50 cents.` };
    } else if (kind === 'rising') {
      const asset = {
        id: 'freeRising', label: 'Rising (buy-back)', shortLabel: 'FR', description: 'holding cost 10/0, buy-back 5(T+1), FV = 5t',
        init(config) {
          const T = config.periods;
          const fv = new Array(T + 2).fill(0);
          for (let t = 1; t <= T + 1; t++) fv[t] = 5 * t;
          return { fv, expectedDividend: -5, terminalValue: 5 * (T + 1) };
        },
        fundamentalValue(period, state) { return state.fv[period]; },
        modelBasedFV(period, state) { return state.fv[period]; },
        heuristicParts(period, state) { return { anchor: state.fv[1], dividendSignal: state.fv[period], narrative: 0 }; },
        drawDividend(period, state, rng) { return rng() < 0.5 ? -10 : 0; },
      };
      m = { asset, buyBack: (T) => 5 * (T + 1), kind,
        dividendText: 'a holding cost of 10 cents with probability one half and of 0 cents with probability one half (the cost is taken from your cash), 5 cents on average',
        endText: (T) => `After period ${T} every share is bought back from its holder for ${5 * (T + 1)} cents.` };
    } else {
      throw new Error('market must be falling, flat or rising');
    }
    marketCache[kind] = m;
    return m;
  }

  /* ---- the prompt and the parser (as replication/run_session_llm.js) - */
  function systemPrompt(T, nOthers, variant, consensus, valueGiven = true) {
    const plain = variant === 'plain';
    const who = plain ? 'traders' : 'participants';
    const one = plain ? 'trader' : 'participant';
    const first = plain ? 'You are a trader in a small market.' : 'You are a participant in a laboratory experiment on asset markets.';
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

  /* Parse an answer. Returns null when no action can be read. A label counts only at the start of a
     line (markdown marks before or around it are allowed), and the last such line wins, so that a
     number quoted inside the Reason is not taken for the answer. */
  const NUM = '(-?\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|-?\\d+(?:\\.\\d+)?)';
  const lineLabel = (name) => '^[ \\t>*_#-]*' + name + '[ \\t*_]*:[ \\t*_]*';
  function lastMatch(raw, source) {
    const re = new RegExp(source, 'gim');
    let m, last = null;
    while ((m = re.exec(raw)) !== null) { last = m; if (m.index === re.lastIndex) re.lastIndex++; }
    return last;
  }
  function parse(raw) {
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

  /* ---- settings and spending ---------------------------------------- */
  // Prices are dollars per million tokens, as typed into the panel. The defaults are the list prices
  // of deepseek-flash at peak hours on 3 December 2026; they are the user's to correct.
  const settings = {
    market: 'falling', valueGiven: true, consensus: false, variant: 'lab', temperature: null,
    capUsd: 0.35, priceIn: 0.30, priceCached: 0.006, priceOut: 1.20, maxInFlight: 16,
  };
  // What this page load has spent, at the prices above. Kept in memory only: it starts at zero when
  // the page is loaded again.
  const budget = { spent: 0, reserved: 0, requests: 0, refused: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, estimated: 0, servedModels: {} };
  const usageByPrompt = new Map();
  const finished = [];        // records of the sessions that ended, for the download
  let state = null;           // the session being run

  const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
  const num = (el, fallback) => { if (!el) return fallback; const x = parseFloat(el.value); return Number.isFinite(x) ? x : fallback; };

  function readSettings() {
    const m = $('fp-market'); if (m && MARKETS.includes(m.value)) settings.market = m.value;
    const v = $('fp-value-given'); if (v) settings.valueGiven = !!v.checked;
    const c = $('fp-consensus'); if (c) settings.consensus = !!c.checked;
    const w = $('fp-variant'); if (w) settings.variant = w.value === 'plain' ? 'plain' : 'lab';
    const t = $('fp-temperature');
    if (t) { const x = parseFloat(t.value); settings.temperature = (t.value.trim() !== '' && Number.isFinite(x) && x >= 0 && x <= 2) ? x : null; }
    settings.capUsd      = Math.max(0, num($('fp-cap'), settings.capUsd));
    settings.priceIn     = Math.max(0, num($('fp-price-in'), settings.priceIn));
    settings.priceCached = Math.max(0, num($('fp-price-cached'), settings.priceCached));
    settings.priceOut    = Math.max(0, num($('fp-price-out'), settings.priceOut));
    return settings;
  }

  const usd = (x) => '$' + (x < 0.1 ? x.toFixed(3) : x.toFixed(2));

  /* The address a request, and with it the key, would be sent to. The page's built-in addresses for
     OpenAI, Gemini and Claude (ai.js, PROVIDERS) are not the providers' own: they are relays on another
     domain. Plan IV sends a key there only if the user has typed that address in. */
  const OWN_HOSTS = ['api.openai.com', 'generativelanguage.googleapis.com', 'api.anthropic.com', 'api.deepseek.com'];
  function keyDestination(aiCfg) {
    const providerKey = (aiCfg && aiCfg.provider) || AI.DEFAULT_PROVIDER;
    const typed = aiCfg && (aiCfg.endpoint || '').trim();
    const url = typed || AI.getDefaultEndpoint(providerKey);
    let host = '';
    try { host = new URL(url).hostname; } catch (e) { /* reported as not the provider's own */ }
    return { host, typed: !!typed, own: OWN_HOSTS.includes(host), label: AI.getProvider(providerKey).label };
  }

  /* A session asks every trader once in every period. The estimate takes 900 prompt tokens and 60
     answer tokens per request (the sessions of 3 December 2026 used about that) at the prices typed in,
     with no cache discount. */
  function estimateSession(app) {
    const N = Object.keys(app.agents || {}).length || app.TOTAL_N || 10;
    const requests = N * (app.config.periods || 20) * (app.config.roundsPerSession || 4);
    return { requests, usd: requests * (900 * settings.priceIn + 60 * settings.priceOut) / 1e6 };
  }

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
  const limiter = new Limiter(settings.maxInFlight);

  /* One request. It is not sent when what has been spent, what the requests in flight could cost at
     most and what this request could cost at most would together pass the cap. A request whose answer
     carries token counts is charged what it used; one that failed after it was sent is charged its
     worst case. */
  async function callModel(st, aiCfg, system, user, rec) {
    const maxOut = aiCfg.maxTokens || 1024;
    const worst = (Math.ceil((system.length + user.length) / 2) * settings.priceIn + maxOut * settings.priceOut) / 1e6;
    if (!(budget.spent + budget.reserved + worst <= settings.capUsd)) {
      budget.refused++;
      st.capReached = true;
      const err = new Error('spending cap reached: request not sent');
      err.status = 402;
      throw err;
    }
    budget.reserved += worst;
    const t0 = Date.now();
    let charged = false;
    const settle = (x) => { if (!charged) { charged = true; budget.reserved -= worst; budget.spent += x; } };
    try {
      const raw = await limiter.run(() => AI.call(aiCfg, system, user));
      const u = usageByPrompt.get(user);
      if (u) {
        usageByPrompt.delete(user);
        rec.usage = u;
        const fresh = Math.max(0, (u.prompt_tokens || 0) - (u.cached_tokens || 0));
        settle((fresh * settings.priceIn + (u.cached_tokens || 0) * settings.priceCached + (u.completion_tokens || 0) * settings.priceOut) / 1e6);
        budget.promptTokens += u.prompt_tokens || 0; budget.cachedTokens += u.cached_tokens || 0; budget.completionTokens += u.completion_tokens || 0;
        if (u.served_model) budget.servedModels[u.served_model] = (budget.servedModels[u.served_model] || 0) + 1;
      } else {
        // the provider's answer carried no token counts: four characters to a token
        const pin = Math.ceil((system.length + user.length) / 4), pout = Math.ceil(String(raw || '').length / 4);
        settle((pin * settings.priceIn + pout * settings.priceOut) / 1e6);
        budget.promptTokens += pin; budget.completionTokens += pout; budget.estimated++;
      }
      rec.ms = Date.now() - t0;
      return raw;
    } catch (err) {
      rec.ms = Date.now() - t0;
      usageByPrompt.delete(user);
      settle(err && err.status === 402 ? 0 : worst);
      throw err;
    }
  }

  /* ---- the prompt of a period, one request per trader ---------------- */
  // The number of the consensus line: the mean of the values that five of the other traders, drawn at
  // random, stated in the period before (all of them if fewer than five stated one), rounded to a whole
  // cent. The draw is seeded by session, round, period and trader and does not depend on any answer.
  // It is computed in every session; under the consensus treatment it is shown, otherwise only stored.
  function drawConsensus(st, round, prevPeriod, selfId, fvPrev, scale) {
    const m = st.statedValues[round] && st.statedValues[round][prevPeriod];
    if (!m) return null;
    const ids = Object.keys(m).map(Number).filter((id) => id !== selfId && Number.isFinite(m[id])).sort((x, y) => x - y);
    if (!ids.length) return null;
    const rnd = makeRNG(((st.seed >>> 0) ^ Math.imul(round, 0x9E3779B1) ^ Math.imul(prevPeriod, 0x85EBCA6B) ^ Math.imul(selfId + 1, 0xC2B2AE35) ^ 0xC0115E15) >>> 0);
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = ids[i]; ids[i] = ids[j]; ids[j] = t; }
    const pick = ids.slice(0, K_SUBSET).sort((x, y) => x - y);
    const vals = pick.map((id) => m[id]);
    const mean = vals.reduce((x, y) => x + y, 0) / vals.length;
    return { ids: pick, n: vals.length, mean, shown: Math.round(mean), far: vals.filter((x) => Math.abs(x - fvPrev) > 0.25 * scale).length };
  }

  async function beliefs(st, agents, mkt, conf, aiCfg) {
    try {
      const list = Object.values(agents).filter((a) => a && a.type === 'utility');
      const system = systemPrompt(conf.periods, list.length - 1, st.variant, st.consensus, st.valueGiven);
      if (st.systemPrompt == null) st.systemPrompt = system;
      const mk = st.mk, K = st.K, variant = st.variant, consensus = st.consensus, valueGiven = st.valueGiven;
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
      st.scale = fvScale;
      const soFar = [], divs = [];
      for (let p = 1; p < periodNow; p++) soFar.push(`p${p} ${fmt0(lastTradeOf(round, p))}`);
      for (const d of mkt.dividendHistory) if (d.round === round && d.period < periodNow) divs.push(`p${d.period} ${fmt0(d.value)}`);
      const label = variant === 'plain' ? 'trader' : 'participant';
      const cfg = Object.assign({}, aiCfg);
      if (st.temperature != null) cfg.temperature = st.temperature;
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
        const cons = periodNow > 1 ? drawConsensus(st, round, periodNow - 1, a.id, fvAt(periodNow - 1), fvScale) : null;
        if (consensus && periodNow > 1) {
          const whoPl = variant === 'plain' ? 'traders' : 'participants';
          L.push(cons
            ? `- Average of the values that ${cons.n === K_SUBSET ? 'five' : cons.n} of the other ${whoPl}, drawn at random, stated in period ${periodNow - 1}: ${cons.shown} cents.`
            : `- No average is available for period ${periodNow - 1}.`);
        }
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
            const e = st.roundEnd[r] && st.roundEnd[r][a.id];
            if (e) {
              const earn = Math.round(e.cash + K * e.inventory);
              L.push(K > 0
                ? `  Your earnings in that round: ${earn} cents (${Math.round(e.cash)} cents in cash plus ${e.inventory} shares bought back at ${K} cents each). You had started it with ${Math.round(a.initialCash)} cents and ${a.initialInventory} shares.`
                : `  Your earnings in that round, the cash you held at its end: ${earn} cents. You had started it with ${Math.round(a.initialCash)} cents and ${a.initialInventory} shares, and you held ${e.inventory} shares at its end.`);
            }
          }
        }
        const user = L.join('\n');
        a.lastLLMPrompt = { system, user, plan: 'IV', ts: Date.now() };
        const rec = { round, period: periodNow, agentId: a.id, exp, fv: fvAt(periodNow), user, consensus: consRec };
        st.calls.push(rec);
        try {
          const raw = await callModel(st, cfg, system, user, rec);
          a.lastLLMResponse = raw;
          rec.response = raw;
          const parsed = parse(raw);
          rec.parsed = parsed;
          if (parsed && parsed.usable && Number.isFinite(parsed.value) && parsed.value >= 0) {
            ((st.statedValues[round] = st.statedValues[round] || {})[periodNow] = st.statedValues[round][periodNow] || {})[a.id] = parsed.value;
          }
          // An answer without an action, or a BUY/SELL without a price, is no decision: the trader
          // holds, and the answer is counted as unusable (not as a choice to hold).
          if (!parsed || !parsed.usable) return null;
          return { id: a.id, entry: { free: true, action: parsed.action, price: parsed.price, value: parsed.value, reason: parsed.reason } };
        } catch (err) {
          a.lastLLMResponse = '[error] ' + (err.message || err);
          rec.error = String(err && err.message || err).slice(0, 400);
          rec.status = err && err.status; rec.attempts = err && err.attempts;
          reportFailure(a, aiCfg, system, user, err);
          return null;
        }
      });
      const results = await Promise.all(tasks);
      const out = {};
      for (const r of results) if (r) out[r.id] = r.entry;
      return out;
    } finally {
      st.pending = false;
      afterPeriod(st);
    }
  }

  // The page's own warning panel for failed model calls (main.js listens for this event).
  function reportFailure(a, aiCfg, system, user, err) {
    if (err && err.status === 402) return;              // the cap: reported once, in the status line
    try {
      const providerKey = aiCfg.provider || AI.DEFAULT_PROVIDER;
      window.dispatchEvent(new CustomEvent('ai-call-failed', { detail: {
        ts: Date.now(), provider: providerKey, model: aiCfg.model || AI.getDefaultModel(providerKey),
        endpoint: AI._redactEndpoint ? AI._redactEndpoint(aiCfg.endpoint || AI.getDefaultEndpoint(providerKey)) : '',
        agentId: a.id, agentName: a.displayName || ('A' + a.id), plan: 'IV', system, user,
        status: Number.isFinite(err.status) ? err.status : null,
        attempts: Number.isFinite(err.attempts) ? err.attempts : 1,
        retryAfter: Number.isFinite(err.retryAfter) ? err.retryAfter : null,
        errorMsg: String(err.message || err),
        errorBody: err && err.body ? String(err.body).slice(0, 2000) : '',
      } }));
    } catch (e) { /* the panel is a convenience */ }
  }

  function afterPeriod(st) {
    if (st !== state) return;
    if (st.capReached && !st.capReported) {
      st.capReported = true;
      if (typeof App !== 'undefined') {
        App.pause();
        App._setAiStatus(`Plan IV stopped: the spending cap of ${usd(settings.capUsd)} is reached (${usd(budget.spent)} spent on this page). The session is not complete. Raise the cap and start again.`);
      }
    }
    renderPanel();
  }

  /* ---- the order rule ------------------------------------------------ */
  function decideFree(agent, c) {
    agent.subjectiveValuation = null; agent.reportedValuation = null; agent._lastBelief = null;
    const e = c && c.llmActions && c.llmActions[agent.id];
    if (!e) return { type: 'hold', passive: false, reasoning: { ruleUsed: 'awaiting_llm', triggerCondition: 'no answer for this period' } };
    delete c.llmActions[agent.id];
    const reasoning = { ruleUsed: 'llm_free_limit', triggerCondition: `model chose ${e.action} at ${e.price}`, llmReason: e.reason || '' };
    const p = Number.isFinite(e.price) ? Math.round(e.price) : null;
    if (e.action === 'BUY' && p != null && p >= 1 && agent.cash >= p) return { type: 'bid', price: p, quantity: 1, passive: true, reasoning };
    if (e.action === 'SELL' && p != null && p >= 1 && agent.inventory >= 1) return { type: 'ask', price: p, quantity: 1, passive: true, reasoning };
    if (e.action === 'HOLD') return { type: 'hold', passive: false, reasoning };
    reasoning.ruleUsed = 'llm_action_invalid';
    return { type: 'hold', passive: false, reasoning };
  }

  /* ---- outcomes by round (definitions of analysis/pilot_e1.py) ------- */
  // at the value: within 1 per cent of the mean value of a round; far: more than 25 per cent away
  function roundStats(st, market) {
    const out = [];
    const scale = st.scale || 1;
    const rounds = {};
    for (const c of st.calls) (rounds[c.round] = rounds[c.round] || []).push(c);
    for (const r of Object.keys(rounds).map(Number).sort((x, y) => x - y)) {
      const cs = rounds[r];
      const row = { round: r, requests: cs.length, answered: 0, noDecision: 0, stated: 0, atValue: 0, far: 0, devSum: 0,
        buy: 0, sell: 0, hold: 0, periods: 0, allEqual: 0, expStated: 0, expAt: 0, newStated: 0, newAt: 0, trades: 0, priceDevSum: 0 };
      const byPeriod = {};
      for (const c of cs) {
        if (c.response == null && c.error == null) continue;          // still in flight
        row.answered++;
        const q = c.parsed;
        if (!q || !q.usable) { row.noDecision++; continue; }
        if (q.action === 'BUY') row.buy++; else if (q.action === 'SELL') row.sell++; else row.hold++;
        if (q.value == null || !(q.value >= 0)) continue;
        row.stated++;
        const d = q.value - c.fv;
        const at = Math.abs(d) <= 0.01 * scale;
        if (at) row.atValue++;
        if (Math.abs(d) > 0.25 * scale) row.far++;
        row.devSum += d / scale;
        if (c.exp > 0) { row.expStated++; if (at) row.expAt++; } else { row.newStated++; if (at) row.newAt++; }
        (byPeriod[c.period] = byPeriod[c.period] || []).push(q.value);
      }
      for (const p of Object.keys(byPeriod)) { row.periods++; if (byPeriod[p].every((x) => x === byPeriod[p][0])) row.allEqual++; }
      if (market) {
        for (const t of market.trades) {
          if (t.round !== r) continue;
          row.trades++;
          row.priceDevSum += (t.price - market.fundamentalValue(t.period != null ? t.period : 1)) / scale;
        }
      }
      out.push(row);
    }
    return out;
  }

  const pct = (a, b) => (b > 0 ? (100 * a / b).toFixed(0) + '%' : '–');
  const signed = (x) => (Number.isFinite(x) ? (x > 0 ? '+' : '') + x.toFixed(1) + '%' : '–');

  function sessionRecord(app, st) {
    const m = app.market, conf = app.config;
    const fv = {};
    const R = conf.roundsPerSession || 1;
    for (let r = 1; r <= R; r++) { fv[r] = []; for (let p = 1; p <= conf.periods; p++) fv[r].push(m.fundamentalValue(p)); }
    const agentsEnd = {};
    for (const id of Object.keys(app.agents)) { const a = app.agents[id]; agentsEnd[a.id] = { cash: a.cash, inventory: a.inventory, roundsPlayed: a.roundsPlayed | 0 }; }
    return {
      plan: 'IV', session: app.currentSession, seed: st.seed,
      market: st.market, promptVariant: st.variant, consensus: st.consensus, valueGiven: st.valueGiven,
      temperature: st.temperature == null ? 'as coded (0.4)' : st.temperature,
      provider: app.aiConfig.provider, model: app.aiConfig.model,
      N: Object.keys(app.agents).length, R, T: conf.periods, ticksPerPeriod: conf.ticksPerPeriod,
      replacementRound: app.replacementRound, newTradersInReplacementRound: app.treatmentSize,
      buyBackPerShare: st.K, valueScale: st.scale,
      systemPrompt: st.systemPrompt,
      fundamentalValue: fv,
      rounds: roundStats(st, m),
      trades: m.trades.map((t) => ({ round: t.round, period: t.period, tick: t.tick, price: t.price, buyerId: t.buyerId, sellerId: t.sellerId })),
      dividends: m.dividendHistory.map((d) => ({ round: d.round, period: d.period, value: d.value })),
      positionsAtRoundEnd: st.roundEnd, positionsAtSessionEnd: agentsEnd,
      calls: st.calls.map((c) => ({ round: c.round, period: c.period, agentId: c.agentId, exp: c.exp, fv: c.fv, user: c.user,
        response: c.response, parsed: c.parsed || null, consensus: c.consensus, usage: c.usage || null, ms: c.ms, error: c.error, status: c.status })),
      complete: !st.capReached && app.engine.isFinished(),
      endedAt: new Date().toISOString(),
    };
  }

  /* ---- the panel ------------------------------------------------------ */
  function cssVar(name, fallback) {
    try { const v = getComputedStyle(document.body).getPropertyValue(name).trim(); return v || fallback; } catch (e) { return fallback; }
  }

  function renderPanel() {
    const body = $('fp-results');
    if (!body || typeof App === 'undefined') return;
    const st = state;
    const sp = $('fp-spend');
    if (sp) {
      const models = Object.keys(budget.servedModels);
      sp.textContent = `This page: ${budget.requests} requests, ${budget.promptTokens.toLocaleString('en-US')} prompt and ${budget.completionTokens.toLocaleString('en-US')} answer tokens, ${usd(budget.spent)} of a cap of ${usd(settings.capUsd)} at the prices entered`
        + (budget.refused ? `; ${budget.refused} requests not sent because of the cap` : '')
        + (budget.estimated ? `; ${budget.estimated} answers carried no token counts and were estimated` : '')
        + (models.length ? `. Model served: ${models.join(', ')}.` : '.');
    }
    const dl = $('fp-download');
    if (dl) dl.disabled = finished.length === 0;
    if (!st || App.plan !== 'IV') { body.innerHTML = '<p class="muted">Choose Plan IV and press Start. The table fills in period by period.</p>'; drawChart(null); return; }
    const rows = roundStats(st, App.market);
    const mixed = rows.some((r) => r.expStated > 0 && r.newStated > 0);
    const head = ['Round', 'Answers', 'No decision', 'At the value', 'Far from it', 'Stated value − value', 'Periods in which all agree', 'Buy / sell / hold', 'Trades', 'Trade price − value']
      .concat(mixed ? ['At the value: experienced', 'new'] : []);
    const tr = rows.map((r) => {
      const cells = [r.round, `${r.answered} of ${r.requests}`, r.noDecision, pct(r.atValue, r.stated), pct(r.far, r.stated),
        r.stated ? signed(100 * r.devSum / r.stated) : '–', r.periods ? pct(r.allEqual, r.periods) : '–',
        `${r.buy} / ${r.sell} / ${r.hold}`, r.trades, r.trades ? signed(100 * r.priceDevSum / r.trades) : '–']
        .concat(mixed ? [pct(r.expAt, r.expStated), pct(r.newAt, r.newStated)] : []);
      return '<tr>' + cells.map((c, i) => `<td${i ? ' class="num"' : ''}>${c}</td>`).join('') + '</tr>';
    }).join('');
    const what = `${st.market} market, value ${st.valueGiven ? 'given' : 'not given'}${st.consensus ? ', average of others shown' : ''}, ${st.variant === 'plain' ? 'plain' : 'laboratory'} wording`;
    body.innerHTML = `<p class="fp-what">Session ${App.currentSession || 1}: ${what}.</p>`
      + (rows.length
        ? `<table class="fp-table"><thead><tr>${head.map((h, i) => `<th${i ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${tr}</tbody></table>`
        : '<p class="muted">Waiting for the first answers.</p>');
    drawChart(st);
  }

  /* Stated values against the fundamental value, period by period over the session. */
  let chartGeom = null;
  function drawChart(st) {
    const cv = $('fp-chart');
    if (!cv || !cv.getContext) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 800, h = cv.clientHeight || 260;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    chartGeom = null;
    if (!st || typeof App === 'undefined' || !App.market) return;
    const conf = App.config, T = conf.periods, R = conf.roundsPerSession || 1, n = R * T;
    const m = App.market;
    const fg1 = cssVar('--fg-1', '#3d4250'), fg3 = cssVar('--fg-3', '#9aa0ad'), border = cssVar('--border', '#dfe1e6');
    const cFv = cssVar('--fv', '#d97706'), cPrice = cssVar('--blue', '#2563eb'), cMean = cssVar('--teal', '#0d9488');
    const pts = [], mean = new Array(n + 1).fill(null), cnt = new Array(n + 1).fill(0), sum = new Array(n + 1).fill(0);
    let ymax = 0;
    const fvOf = (gp) => m.fundamentalValue(((gp - 1) % T) + 1);
    for (let gp = 1; gp <= n; gp++) ymax = Math.max(ymax, fvOf(gp));
    for (const c of st.calls) {
      const q = c.parsed;
      if (!q || !q.usable || q.value == null || !(q.value >= 0)) continue;
      const gp = (c.round - 1) * T + c.period;
      pts.push([gp, q.value]); sum[gp] += q.value; cnt[gp]++;
    }
    for (let gp = 1; gp <= n; gp++) if (cnt[gp]) mean[gp] = sum[gp] / cnt[gp];
    const trades = m.trades.map((t) => [(t.round - 1) * T + (t.period != null ? t.period : 1), t.price]);
    // the axis follows the value and the trade prices; a stated value far above it is drawn at the top edge
    for (const t of trades) ymax = Math.max(ymax, t[1]);
    // round steps on the axis: 1, 2, 2.5 or 5 times a power of ten, four or five of them
    const rawStep = Math.max(1, ymax * 1.1 / 5), pow = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const step = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((k) => k >= rawStep);
    const top = step * Math.ceil(ymax * 1.1 / step);
    const L = 44, Rr = 12, Tp = 26, B = 28;
    const x = (gp) => L + (gp - 0.5) * (w - L - Rr) / n;
    const y = (v) => Tp + (1 - Math.min(v, top) / top) * (h - Tp - B);
    g.font = '11px ' + cssVar('--font-ui', 'Helvetica, Arial, sans-serif');
    g.lineWidth = 1; g.strokeStyle = border; g.fillStyle = fg3; g.textAlign = 'right'; g.textBaseline = 'middle';
    for (let v = 0; v <= top + 1e-9; v += step) {
      g.beginPath(); g.moveTo(L, y(v)); g.lineTo(w - Rr, y(v)); g.stroke();
      g.fillText(String(Math.round(v)), L - 6, y(v));
    }
    g.textAlign = 'center'; g.textBaseline = 'top';
    for (let r = 1; r <= R; r++) {
      g.fillText('round ' + r, (x((r - 1) * T + 1) + x(r * T)) / 2, h - B + 8);
      if (r > 1) { g.beginPath(); g.setLineDash([3, 3]); g.moveTo(x((r - 1) * T + 0.5), Tp); g.lineTo(x((r - 1) * T + 0.5), h - B); g.stroke(); g.setLineDash([]); }
    }
    // stated values: one dot per answer; values above the axis are clipped to its top
    g.fillStyle = fg3; g.globalAlpha = 0.45;
    for (const p of pts) { g.beginPath(); g.arc(x(p[0]), y(p[1]), 2.2, 0, 2 * Math.PI); g.fill(); }
    g.globalAlpha = 1;
    // fundamental value
    g.strokeStyle = cFv; g.lineWidth = 2;
    for (let r = 1; r <= R; r++) { g.beginPath(); for (let p = 1; p <= T; p++) { const gp = (r - 1) * T + p; if (p === 1) g.moveTo(x(gp), y(fvOf(gp))); else g.lineTo(x(gp), y(fvOf(gp))); } g.stroke(); }
    // mean stated value
    g.strokeStyle = cMean; g.lineWidth = 2;
    for (let r = 1; r <= R; r++) { g.beginPath(); let open = false; for (let p = 1; p <= T; p++) { const gp = (r - 1) * T + p; if (mean[gp] == null) { open = false; continue; } if (!open) { g.moveTo(x(gp), y(mean[gp])); open = true; } else g.lineTo(x(gp), y(mean[gp])); } g.stroke(); }
    // trades
    g.fillStyle = cPrice; g.strokeStyle = cssVar('--bg-1', '#ffffff'); g.lineWidth = 1.5;
    for (const t of trades) { g.beginPath(); g.arc(x(t[0]), y(t[1]), 3.6, 0, 2 * Math.PI); g.fill(); g.stroke(); }
    // legend: marks in the series colours, words in the text colour
    g.textAlign = 'left'; g.textBaseline = 'middle';
    let lx = L;
    const item = (draw, text) => { draw(lx + 9, 12); g.fillStyle = fg1; g.fillText(text, lx + 22, 12); lx += 34 + g.measureText(text).width; };
    item((cx, cy) => { g.strokeStyle = cFv; g.lineWidth = 2; g.beginPath(); g.moveTo(cx - 8, cy); g.lineTo(cx + 8, cy); g.stroke(); }, 'fundamental value');
    item((cx, cy) => { g.strokeStyle = cMean; g.lineWidth = 2; g.beginPath(); g.moveTo(cx - 8, cy); g.lineTo(cx + 8, cy); g.stroke(); }, 'mean stated value');
    item((cx, cy) => { g.fillStyle = fg3; g.globalAlpha = 0.6; g.beginPath(); g.arc(cx, cy, 2.4, 0, 2 * Math.PI); g.fill(); g.globalAlpha = 1; }, 'stated values');
    item((cx, cy) => { g.fillStyle = cPrice; g.beginPath(); g.arc(cx, cy, 3.6, 0, 2 * Math.PI); g.fill(); }, 'trades');
    chartGeom = { L, Rr, w, n, T, mean, cnt, fvOf, trades, pts };
  }

  function chartHover(ev) {
    const tip = $('fp-tip'), cv = $('fp-chart');
    if (!tip || !cv) return;
    const gm = chartGeom;
    if (!gm) { tip.hidden = true; return; }
    const rect = cv.getBoundingClientRect();
    const gp = Math.floor((ev.clientX - rect.left - gm.L) / ((gm.w - gm.L - gm.Rr) / gm.n)) + 1;
    if (gp < 1 || gp > gm.n) { tip.hidden = true; return; }
    const r = Math.floor((gp - 1) / gm.T) + 1, p = ((gp - 1) % gm.T) + 1;
    const tr = gm.trades.filter((t) => t[0] === gp).map((t) => t[1]);
    const vals = gm.pts.filter((q) => q[0] === gp).map((q) => q[1]);
    const lines = [`Round ${r}, period ${p}`, `Fundamental value: ${fmt0(gm.fvOf(gp))}`];
    if (vals.length) lines.push(`Stated values: ${vals.length}, mean ${gm.mean[gp].toFixed(1)}, from ${Math.min(...vals)} to ${Math.max(...vals)}`);
    else lines.push('No stated value yet');
    lines.push(tr.length ? `Trades: ${tr.length} at ${tr.join(', ')}` : 'No trade');
    tip.textContent = lines.join('\n');
    tip.hidden = false;
    const box = cv.parentElement.getBoundingClientRect();
    tip.style.left = Math.min(ev.clientX - box.left + 12, box.width - 250) + 'px';
    tip.style.top = (ev.clientY - box.top + 12) + 'px';
  }

  function download() {
    if (!finished.length) return;
    const data = {
      what: 'Sessions of Plan IV run on the page (platform/js/freeplan.js): language-model traders who state a value and set the price of their own order.',
      note: 'Prices are dollars per million tokens as typed into the page; the spending figures are the page\'s own count at those prices, not the provider\'s bill.',
      prices: { input: settings.priceIn, cachedInput: settings.priceCached, output: settings.priceOut },
      spending: { requests: budget.requests, promptTokens: budget.promptTokens, cachedTokens: budget.cachedTokens, completionTokens: budget.completionTokens, usd: budget.spent, capUsd: settings.capUsd, notSent: budget.refused },
      sessions: finished,
    };
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `plan_iv_sessions_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---- wiring ---------------------------------------------------------- */
  function attach(app) {
    readSettings();
    const mk = makeMarket(settings.market);
    const st = {
      mk, K: mk.buyBack(app.config.periods), seed: app.seed >>> 0, scale: null,
      market: settings.market, variant: settings.variant, consensus: settings.consensus, valueGiven: settings.valueGiven,
      temperature: settings.temperature,
      statedValues: {}, roundEnd: {}, calls: [], pending: false, systemPrompt: null, capReached: false, capReported: false,
    };
    // the engine's language-model branch; this plan replaces what it asks and how orders are formed
    app.ctx.plan = 'III';
    app.ctx.freePlan = st;
    // Positions at the end of each round, before the engine resets them. A round's earnings are the
    // cash held at its end plus what is paid for the shares after the last period.
    const lg = app.logger, orig = lg.logRoundFinalCash;
    lg.logRoundFinalCash = function (round, byAgent) {
      const snap = {};
      for (const id of Object.keys(app.agents)) {
        const a = app.agents[id];
        snap[a.id] = { cash: a.cash, inventory: a.inventory };
        if (st.K > 0 && byAgent) byAgent[a.id] = Math.round((a.cash + st.K * a.inventory) * 100) / 100;
      }
      st.roundEnd[round] = snap;
      return orig.call(this, round, byAgent);
    };
    state = st;
    renderPanel();
  }

  function install() {
    if (typeof App === 'undefined' || typeof Engine === 'undefined' || typeof AI === 'undefined' || typeof UtilityAgent === 'undefined') return;

    const origSetPlan = App._setPlan;
    App._setPlan = function (plan) {
      if (plan !== 'IV') return origSetPlan.call(this, plan);
      // The first time, with no key typed yet: the provider whose built-in address is its own.
      if (!this._fpVisited) {
        this._fpVisited = true;
        const sel = $('ai-provider-iv');
        if (sel && AI.PROVIDERS.deepseek && !(this.aiConfig.apiKey || '').trim() && !(this.aiConfig.endpoint || '').trim()) {
          sel.value = 'deepseek';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      this.plan = 'IV';
      this._syncPlanButtons();
      this._setAiStatus('');
      this.rebuild();
    };
    const origSync = App._syncPlanButtons;
    App._syncPlanButtons = function () {
      origSync.call(this);
      document.body.classList.toggle('plan-iv', this.plan === 'IV');
    };

    const origPre = App._assetForSession, origPost = App._postAssetForSession;
    App._assetForSession = function (s) { return this.plan === 'IV' ? makeMarket(readSettings().market).asset : origPre.call(this, s); };
    App._postAssetForSession = function (s) { return this.plan === 'IV' ? makeMarket(readSettings().market).asset : origPost.call(this, s); };

    const origRebuild = App.rebuild;
    App.rebuild = function () {
      origRebuild.call(this);
      if (this.plan === 'IV') attach(this); else { state = null; renderPanel(); }
    };

    const origStart = App.start;
    App.start = function () {
      if (this.plan !== 'IV') return origStart.call(this);
      if (this._batchRunning) return;
      readSettings();
      const key = this.aiConfig && (this.aiConfig.apiKey || '').trim();
      if (!key) {
        this._setAiStatus('Plan IV requires an API key — enter one in the Plan IV panel.');
        this._shakeMissingApiKey();
        return;
      }
      const dest = keyDestination(this.aiConfig);
      if (!dest.typed && !dest.own) {
        this._setAiStatus(`Not started: the page's built-in address for ${dest.label} is a relay (${dest.host}), not the provider's own, and the key would pass through it. Type the provider's own address into Endpoint, or choose DeepSeek, whose built-in address is the provider's.`);
        return;
      }
      const est = estimateSession(this);
      if (budget.spent + budget.reserved + est.usd > settings.capUsd) {
        this._setAiStatus(`Not started: one session is ${est.requests} requests, about ${usd(est.usd)} at the prices entered, and the spending cap leaves ${usd(Math.max(0, settings.capUsd - budget.spent))}. Raise the cap to run it.`);
        return;
      }
      origStart.call(this);
      this._setAiStatus(`Plan IV — session ${this.currentSession}: ${est.requests} requests, about ${usd(est.usd)} at the prices entered. The engine waits for every period's answers.`);
    };

    const origExport = App.exportBatch;
    App.exportBatch = function () {
      if (this.plan === 'IV') {
        const total = this._batchTotalSessions || 10;
        const done = Array.isArray(this._exportSessions) ? this._exportSessions.length : 0;
        if (done < total && !this._batchRunning && this._pendingSession == null) {
          this._setAiStatus('Under Plan IV every session is paid for, so the ten-session run of the Export button is switched off. Run sessions one at a time with Start; their record can be downloaded in the Plan IV panel.');
          return Promise.resolve();
        }
      }
      return origExport.apply(this, arguments);
    };

    const origSnap = App._snapshotSession;
    App._snapshotSession = function () {
      const snap = origSnap.call(this);
      if (this.plan === 'IV' && state) {
        const rec = sessionRecord(this, state);
        finished.push(rec);
        if (snap && typeof snap === 'object') snap.planIV = rec;
        renderPanel();
      }
      return snap;
    };

    const origSchedule = Engine.prototype._schedulePlanLLM;
    Engine.prototype._schedulePlanLLM = function () {
      const fp = this.ctx && this.ctx.freePlan;
      if (!fp) return origSchedule.call(this);
      if (this.isFinished()) return;                       // answers nobody can use
      if (!this.ctx.aiConfig || !this.ctx.aiConfig.apiKey) return;
      fp.pending = true;
      return origSchedule.call(this);
    };
    const origStep = Engine.prototype.step;
    Engine.prototype.step = function () {
      const fp = this.ctx && this.ctx.freePlan;
      if (fp && fp.pending) return;                        // this period's answers are still in flight
      return origStep.call(this);
    };
    // The engine's loop (engine.js:69-83) with one difference: it stops stepping within a frame as
    // soon as a period's answers are pending, and polls until they have landed.
    const origLoop = Engine.prototype._loop;
    Engine.prototype._loop = function () {
      const fp = this.ctx && this.ctx.freePlan;
      if (!fp) return origLoop.call(this);
      if (!this.running) return;
      if (fp.pending) { this._timer = setTimeout(() => this._loop(), Math.max(this.tickInterval || 0, 15)); return; }
      const batch = this.config.ticksPerFrame || 1;
      for (let i = 0; i < batch; i++) {
        this.step();
        if (this.isFinished()) {
          this.running = false;
          if (this.onTick) this.onTick();
          if (this.onEnd) this.onEnd();
          return;
        }
        if (fp.pending) break;
      }
      if (this.onTick) this.onTick();
      this._timer = setTimeout(() => this._loop(), this.tickInterval);
    };

    const origBeliefs = AI.getPlanBeliefs;
    AI.getPlanBeliefs = function (agents, mkt, conf, aiCfg) {
      const app = (typeof App !== 'undefined') ? App : null;
      const fp = app && app.ctx && app.ctx.freePlan;
      if (!fp || app.market !== mkt) return origBeliefs.apply(this, arguments);
      if (app.engine && app.engine.isFinished()) { fp.pending = false; return Promise.resolve({}); }
      return beliefs(fp, agents, mkt, conf, aiCfg);
    };

    const origDecide = UtilityAgent.prototype.decide;
    UtilityAgent.prototype.decide = function (mkt, rng, c) {
      if (!(c && c.freePlan)) return origDecide.call(this, mkt, rng, c);
      return decideFree(this, c);
    };

    // The formula line above the price chart (ui.js:845-856 looks it up by asset identifier and falls
    // back to Linear Declining for one it does not know).
    if (typeof UI !== 'undefined' && typeof UI._renderFvFormula === 'function') {
      const origFormula = UI._renderFvFormula;
      const FORMULA = { flat: 'FV<sub>t</sub> = 50', rising: 'FV<sub>t</sub> = 5 &middot; t' };
      UI._renderFvFormula = function (v) {
        const st = state;
        if (st && App.plan === 'IV' && FORMULA[st.market]) {
          const key = 'planIV:' + st.market;
          if (this._lastAssetFormulaId !== key) {
            const target = $('fig1-fv-formula');
            if (target) { target.innerHTML = FORMULA[st.market]; this._lastAssetFormulaId = key; }
          }
          return;
        }
        return origFormula.call(this, v);
      };
    }

    // Token counts: read from a copy of the provider's answer to a request of this plan.
    if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
      const origFetch = window.fetch;
      window.fetch = function (url, init) {
        const p = origFetch.apply(this, arguments);
        const st = state;
        if (!st || !init || typeof init.body !== 'string') return p;
        let user = null;
        try {
          const j = JSON.parse(init.body);
          const ms = j && j.messages;
          if (Array.isArray(ms)) for (const m of ms) if (m && m.role === 'user' && typeof m.content === 'string') user = m.content;
        } catch (e) { return p; }
        if (user == null || !/^You are (?:participant|trader) \d+\.\n/.test(user)) return p;
        budget.requests++;
        return p.then(async (res) => {
          try {
            const j = await res.clone().json();
            const u = j && j.usage;
            if (u) {
              const cached = (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || u.prompt_cache_hit_tokens || 0;
              usageByPrompt.set(user, { prompt_tokens: u.prompt_tokens || u.input_tokens || 0, cached_tokens: cached,
                completion_tokens: u.completion_tokens || u.output_tokens || 0, served_model: j.model,
                finish: j.choices && j.choices[0] && j.choices[0].finish_reason });
            }
          } catch (e) { /* not JSON, or an error body: the caller handles it */ }
          return res;
        });
      };
    }
  }

  function init() {
    if (typeof App === 'undefined') return;
    const onChange = () => {
      readSettings();
      // a change of market changes the value path the charts show before a run
      if (App.plan === 'IV' && !App._batchRunning && App._pendingSession == null) App.rebuild();
      renderPanel();
    };
    for (const id of ['fp-market', 'fp-value-given', 'fp-consensus', 'fp-variant']) { const el = $(id); if (el) el.addEventListener('change', onChange); }
    for (const id of ['fp-temperature', 'fp-cap', 'fp-price-in', 'fp-price-cached', 'fp-price-out']) { const el = $(id); if (el) el.addEventListener('input', () => { readSettings(); renderPanel(); }); }
    const dl = $('fp-download'); if (dl) dl.addEventListener('click', download);
    const cv = $('fp-chart');
    if (cv) {
      cv.addEventListener('mousemove', chartHover);
      cv.addEventListener('mouseleave', () => { const t = $('fp-tip'); if (t) t.hidden = true; });
    }
    window.addEventListener('resize', () => renderPanel());
    const sys = $('fp-system-prompt');
    if (sys) sys.textContent = systemPrompt(20, 9, 'lab', false, true);
    renderPanel();
  }

  install();
  if (typeof window !== 'undefined') {
    if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', init); else init();
  }

  return { MARKETS, makeMarket, systemPrompt, parse, settings, budget, finished, roundStats, renderPanel,
    get state() { return state; } };
})();
