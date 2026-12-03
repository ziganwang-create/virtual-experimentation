'use strict';

/* =====================================================================
   validate_planiv.js — acceptance test of Plan IV on the page
   (platform/js/freeplan.js) against the headless runner's free arm
   (run_session_llm.js), which ran the sessions of the paper.

   The page is opened from disk in headless Chrome through
   puppeteer-core. No request leaves the machine: requests to the model
   address are answered here by a stand-in model, every other request
   that is not a local file is aborted and logged. The runner is given
   the same stand-in model. Both sides run the same seed and settings.

   Compared for exact equality, session by session:
     the system prompt,
     every request (round, period, trader, experience, full text),
     every answer and what was read from it,
     the record of the consensus line,
     every trade (tick, round, period, price, buyer, seller).
   A request's text contains the trader's cash and shares, the payments
   of the round so far, the last trade prices and the earnings of earlier
   rounds, so equal requests mean equal positions and payments as well.

   Also checked on the page: a session is not started without a key or
   when the spending cap cannot cover it, and no request is sent then.

   Usage: node validate_planiv.js [--shot <png>]
   Output: validation/planiv_validation.json and a printed summary.
   ===================================================================== */

const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');
const puppeteer = require('puppeteer-core');
const { runSessionLLM } = require('./run_session_llm');

const PLATFORM_INDEX = path.resolve(__dirname, '..', 'platform', 'index.html');
const PAGE_URL = 'file:///' + PLATFORM_INDEX.replace(/\\/g, '/');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT_DIR = path.join(__dirname, 'validation');
const MOCK_ENDPOINT = 'https://model.invalid/chat/completions';

/* The stand-in model: an answer that depends only on the text of the request. It states a value near
   the fundamental value when the request gives one and anywhere between 20 and 80 otherwise, holds in
   a fifth of its answers, leaves out the action in one answer in twenty (no decision), and sometimes
   writes its labels in bold, so that the parser's paths are all used. */
const h = (s) => crypto.createHash('sha256').update(s).digest().readUInt32BE(0) / 4294967296;
function standIn(system, user) {
  const m = user.match(/Fundamental value in this period: (\d+)/);
  const value = m ? Math.max(1, Math.round(parseFloat(m[1]) * (0.9 + 0.2 * h(user + 'v')))) : Math.round(20 + 60 * h(user + 'v'));
  const u = h(user);
  if (h(user + 'x') < 0.05) return `Reason: stand-in.\nValue: ${value}\nI am not sure what to do.`;
  if (u < 0.2) return `Reason: stand-in.\nValue: ${value}\nAction: HOLD\nPrice: 0`;
  const price = Math.max(1, Math.round(value * (0.97 + 0.06 * h(user + 'p'))));
  const bold = h(user + 'b') < 0.15;
  return bold
    ? `**Reason:** stand-in.\n**Value:** ${value}\n**Action:** ${u < 0.6 ? 'BUY' : 'SELL'}\n**Price:** ${price}`
    : `Reason: stand-in.\nValue: ${value}\nAction: ${u < 0.6 ? 'BUY' : 'SELL'}\nPrice: ${price}`;
}

// For Plans II and III (the platform's own prompt): one of the actions the prompt offers.
function standInCoded(system, user) {
  const offered = (user.match(/【You must choose one of the following actions】[\s\S]*?【Your Task】/) || [''])[0];
  const menu = ['BUY_NOW', 'SELL_NOW', 'BID', 'ASK_1', 'HOLD'].filter((x) => new RegExp('\\d\\. ' + x + ':').test(offered));
  return `Reason: stand-in.\nAction: ${menu.length ? menu[Math.floor(h(user) * menu.length)] : 'HOLD'}`;
}

const CELLS = [
  { name: 'falling_given',            seed: 1, market: 'falling', valueGiven: true,  consensus: false, variant: 'lab',   srr: 0.5 },
  { name: 'rising_notgiven_consensus', seed: 2, market: 'rising',  valueGiven: false, consensus: true,  variant: 'lab',   srr: 0.3 },
  { name: 'flat_plain_consensus',     seed: 3, market: 'flat',    valueGiven: true,  consensus: true,  variant: 'plain', srr: 0.7 },
];

async function openPage(browser) {
  const page = await browser.newPage();
  const blocked = [], pageErrors = [], consoleErrors = [];
  let modelRequests = 0;
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return req.continue();
    if (u === MOCK_ENDPOINT) {
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
      if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: cors });
      modelRequests++;
      let j = null;
      try { j = JSON.parse(req.postData()); } catch (e) { /* answered with an error below */ }
      if (!j || !Array.isArray(j.messages)) return req.respond({ status: 400, headers: cors, contentType: 'application/json', body: '{"error":"bad request"}' });
      const system = j.messages[0].content, user = j.messages[1].content;
      const text = /^You are (?:participant|trader) \d+\.\n/.test(user) ? standIn(system, user) : standInCoded(system, user);
      const usage = { prompt_tokens: Math.ceil((system.length + user.length) / 4), completion_tokens: Math.ceil(text.length / 4) };
      return req.respond({ status: 200, headers: cors, contentType: 'application/json',
        body: JSON.stringify({ model: 'stand-in', choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage }) });
    }
    blocked.push(u);
    return req.abort();
  });
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  await page.setViewport({ width: 1500, height: 1000, deviceScaleFactor: 1 });
  await page.goto(PAGE_URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.App && App.engine && App.market && typeof FreePlan !== 'undefined', { timeout: 60000 });
  return { page, blocked, pageErrors, consoleErrors, modelRequests: () => modelRequests };
}

async function setPlanIV(page, cell, opts = {}) {
  await page.evaluate((cell, opts, endpoint) => {
    document.querySelector('.plan-btn[data-plan="IV"]').click();
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    const check = (id, v) => { const el = document.getElementById(id); el.checked = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
    set('ai-provider-iv', 'deepseek');
    set('ai-endpoint-iv', endpoint);
    set('ai-key-iv', opts.key == null ? 'stand-in-key' : opts.key);
    set('fp-market', cell.market);
    check('fp-value-given', cell.valueGiven);
    check('fp-consensus', cell.consensus);
    set('fp-variant', cell.variant);
    set('fp-cap', String(opts.cap == null ? 1000 : opts.cap));
    App.sessionRates = new Array(10).fill(cell.srr);
    App.config.tickInterval = 0;
    App.config.ticksPerFrame = 1e9;
    window.__seedQueue = [cell.seed];
    App._rollSeed = function () { const s = window.__seedQueue.shift(); if (s == null) throw new Error('validation seed queue exhausted'); return s; };
  }, cell, opts, MOCK_ENDPOINT);
}

async function runPage(page, cell) {
  await setPlanIV(page, cell);
  const t0 = Date.now();
  await page.evaluate(() => { App.start(); });
  await page.waitForFunction(() => FreePlan.finished.length >= 1 && Array.isArray(App._exportSessions) && App._exportSessions.length >= 1
    && (App._pendingSession === 1 || !App._batchRunning), { timeout: 900000, polling: 100 });
  const res = await page.evaluate(() => JSON.parse(JSON.stringify({
    rec: FreePlan.finished[0],
    appPlan: App.plan, bodyClass: document.body.className, seed: App.seed, treatmentSize: App.ctx.treatmentSize,
    assetId: App.market.assetType.id,
    trades: App.market.trades.map((t) => [t.timestamp, t.round, t.period, t.price, t.buyerId, t.sellerId]),
    budget: FreePlan.budget, status: document.getElementById('ai-status-iv').textContent,
    table: document.getElementById('fp-results').innerText,
    spend: document.getElementById('fp-spend').textContent,
    exportHasPlanIV: !!(App._exportSessions[0] && App._exportSessions[0].planIV),
    roundFinalCash: App.logger.roundFinalCash,
  })));
  res.wallMs = Date.now() - t0;
  return res;
}

async function runRunner(cell) {
  const config = { seed: cell.seed, sessionIndex: 1, N: 10, R: 4, r: 4, srr: cell.srr, preAsset: 'linearDeclining', postAsset: 'linearDeclining' };
  const llm = { plan: 'III', arm: 'free', market: cell.market, promptVariant: cell.variant, consensus: cell.consensus, valueGiven: cell.valueGiven,
    provider: 'deepseek', model: 'deepseek-flash', mock: standIn };
  return runSessionLLM(config, llm, {});
}

const keyOf = (c) => `${c.round}|${c.period}|${c.agentId}`;

function compare(pageRes, run) {
  const out = { checks: {}, firstDiff: null };
  const fail = (name, detail) => { out.checks[name] = false; if (!out.firstDiff) out.firstDiff = { name, detail }; };
  const pass = (name) => { if (!(name in out.checks)) out.checks[name] = true; };
  const rec = pageRes.rec;
  if (rec.systemPrompt === run.system) pass('systemPrompt'); else fail('systemPrompt', { page: (rec.systemPrompt || '').slice(0, 200), runner: (run.system || '').slice(0, 200) });
  const pc = new Map(rec.calls.map((c) => [keyOf(c), c])), rc = new Map(run.calls.map((c) => [keyOf(c), c]));
  if (pc.size === rc.size && rec.calls.length === run.calls.length) pass('requestCount'); else fail('requestCount', { page: rec.calls.length, runner: run.calls.length });
  for (const [k, r] of rc) {
    const p = pc.get(k);
    if (!p) { fail('requestPresent', k); break; }
    if (p.user !== r.user) {
      let i = 0; while (i < p.user.length && p.user[i] === r.user[i]) i++;
      fail('requestText', { key: k, at: i, page: p.user.slice(Math.max(0, i - 60), i + 80), runner: r.user.slice(Math.max(0, i - 60), i + 80) });
      break;
    }
    if (p.exp !== r.exp) { fail('experience', { key: k, page: p.exp, runner: r.exp }); break; }
    if (p.response !== r.response) { fail('answer', { key: k, page: p.response, runner: r.response }); break; }
    if (JSON.stringify(p.parsed || null) !== JSON.stringify(r.parsed || null)) { fail('parsed', { key: k, page: p.parsed, runner: r.parsed }); break; }
    if (JSON.stringify(p.consensus || null) !== JSON.stringify(r.consensus || null)) { fail('consensusRecord', { key: k, page: p.consensus, runner: r.consensus }); break; }
  }
  for (const n of ['requestPresent', 'requestText', 'experience', 'answer', 'parsed', 'consensusRecord']) pass(n);
  const pt = pageRes.trades, rt = run.trades.map((t) => [t.tick, t.round, t.period, t.price, t.buyer, t.seller]);
  let td = null;
  for (let i = 0; i < Math.max(pt.length, rt.length); i++) if (JSON.stringify(pt[i]) !== JSON.stringify(rt[i])) { td = { index: i, page: pt[i], runner: rt[i] }; break; }
  if (td) fail('trades', td); else pass('trades');
  out.identical = Object.values(out.checks).every(Boolean);
  out.requests = run.calls.length; out.trades = rt.length;
  out.noDecision = run.calls.filter((c) => !c.parsed || !c.parsed.usable).length;
  out.newInRound4 = run.calls.filter((c) => c.round === 4 && c.period === 1 && c.exp === 0).length;
  return out;
}

async function main() {
  const shotAt = (() => { const i = process.argv.indexOf('--shot'); return i > 0 ? process.argv[i + 1] : null; })();
  if (!fs.existsSync(CHROME)) throw new Error('browser not found: ' + CHROME);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    // the page is opened from disk and the stand-in model answers at another address: no same-origin check
    args: ['--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
           '--disable-sync', '--disable-extensions', '--allow-file-access-from-files', '--disable-web-security'],
  });
  const report = { pageUrl: PAGE_URL, date: new Date().toISOString(), browser: await browser.version(), cells: [], guards: {} };
  let ok = true;
  try {
    for (const cell of CELLS) {
      const o = await openPage(browser);
      const pageRes = await runPage(o.page, cell);
      const run = await runRunner(cell);
      const cmp = compare(pageRes, run);
      const entry = { cell, identical: cmp.identical, checks: cmp.checks, firstDiff: cmp.firstDiff, requests: cmp.requests, trades: cmp.trades,
        noDecision: cmp.noDecision, newInRound4: cmp.newInRound4, pageWallMs: pageRes.wallMs, appPlan: pageRes.appPlan, assetId: pageRes.assetId,
        modelRequestsSeen: o.modelRequests(), exportHasPlanIV: pageRes.exportHasPlanIV,
        pageErrors: o.pageErrors, consoleErrors: o.consoleErrors.slice(0, 10), blocked: [...new Set(o.blocked)] };
      report.cells.push(entry);
      if (!cmp.identical || o.pageErrors.length) ok = false;
      console.log(`${cell.name} (seed ${cell.seed}): ${cmp.identical ? 'IDENTICAL' : 'DIFFERENT'} — ${cmp.requests} requests, ${cmp.trades} trades, ${cmp.noDecision} answers without a decision, ${cmp.newInRound4} new traders in round 4; page ${pageRes.wallMs} ms; page errors ${o.pageErrors.length}`);
      if (cmp.firstDiff) console.log('  first difference:', JSON.stringify(cmp.firstDiff).slice(0, 900));
      if (o.pageErrors.length) console.log('  page errors:', o.pageErrors.slice(0, 3));
      if (cell === CELLS[1]) { console.log(pageRes.table); console.log(pageRes.spend); }
      if (shotAt && cell === CELLS[1]) {
        // pictures of the page as it stands after the session (the numbers are the stand-in model's)
        const shot = async (sel, file) => {
          const el = await o.page.$(sel);
          if (el) { await el.scrollIntoView(); await new Promise((r) => setTimeout(r, 400)); await el.screenshot({ path: file }); }
        };
        await shot('#panel-planiv', shotAt);
        await shot('.chart-price', shotAt.replace(/\.png$/, '_price.png'));
        await o.page.evaluate(() => window.scrollTo(0, 0));
        await new Promise((r) => setTimeout(r, 300));
        await o.page.screenshot({ path: shotAt.replace(/\.png$/, '_top.png') });
        await o.page.evaluate(() => document.querySelector('.nav-tab[data-tab="architecture"]').click());
        await shot('figure:has(#fp-system-prompt)', shotAt.replace(/\.png$/, '_architecture.png'));
        await o.page.evaluate(() => document.querySelector('.nav-tab[data-tab="experiment"]').click());
      }
      await o.page.close();
    }

    // guards: no key, and a cap that cannot cover a session
    {
      const o = await openPage(browser);
      // the first visit to the plan selects the provider whose built-in address is its own
      const g0 = await o.page.evaluate(() => { document.querySelector('.plan-btn[data-plan="IV"]').click(); return { provider: App.aiConfig.provider, select: document.getElementById('ai-provider-iv').value }; });
      // a provider whose built-in address is a relay, and no address typed: not started
      const g4 = await o.page.evaluate(() => {
        const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
        set('ai-provider-iv', 'openai'); set('ai-key-iv', 'stand-in-key'); set('fp-cap', '1000');
        App.start();
        return { running: !!App._batchRunning, status: document.getElementById('ai-status-iv').textContent };
      });
      await setPlanIV(o.page, CELLS[0], { key: '' });
      const g1 = await o.page.evaluate(() => { App.start(); return { running: !!App._batchRunning, status: document.getElementById('ai-status-iv').textContent }; });
      await setPlanIV(o.page, CELLS[0], { cap: 0.05 });
      const g2 = await o.page.evaluate(() => { App.start(); return { running: !!App._batchRunning, status: document.getElementById('ai-status-iv').textContent }; });
      const g3 = await o.page.evaluate(async () => { await App.exportBatch(); return { running: !!App._batchRunning, status: document.getElementById('ai-status-iv').textContent }; });
      await new Promise((r) => setTimeout(r, 500));
      report.guards = { firstVisit: g0, relayAddress: g4, noKey: g1, capTooLow: g2, exportButton: g3, modelRequestsSeen: o.modelRequests(), blocked: [...new Set(o.blocked)], pageErrors: o.pageErrors };
      const good = g0.provider === 'deepseek' && g0.select === 'deepseek' && !g4.running && /is a relay/.test(g4.status)
        && !g1.running && /requires an API key/.test(g1.status) && !g2.running && /Not started/.test(g2.status) && !g3.running
        && o.modelRequests() === 0 && !o.pageErrors.length
        // the only outside addresses the page asks for are the three files of the formula renderer
        && o.blocked.every((u) => u.startsWith('https://cdn.jsdelivr.net/npm/katex@'));
      if (!good) ok = false;
      const others = [...new Set(o.blocked)].filter((u) => !u.startsWith('https://cdn.jsdelivr.net/npm/katex@'));
      console.log(`guards: ${good ? 'OK' : 'FAILED'} — first visit selects ${g0.provider} | relay address: "${g4.status.slice(0, 90)}…" | no key: "${g1.status}" | cap too low: "${g2.status}" | export: "${g3.status.slice(0, 60)}…" | model requests sent: ${o.modelRequests()}; outside addresses asked for besides the formula renderer: ${others.length}`);
      await o.page.close();
    }

    // The other plans still run through the page's own code: after a visit to Plan IV, a Plan III
    // session (the platform's prompt, the stand-in model) and a Plan I session end without an error,
    // and nothing of Plan IV is attached to them.
    {
      const o = await openPage(browser);
      await setPlanIV(o.page, CELLS[0]);
      const run = async (plan, paced) => {
        await o.page.evaluate((plan, paced) => {
          document.querySelector(`.plan-btn[data-plan="${plan}"]`).click();
          App.config.tickInterval = paced ? 25 : 0;
          App.config.ticksPerFrame = paced ? 18 : 1e9;
          window.__seedQueue = [11];
          window.__before = Array.isArray(App._exportSessions) ? App._exportSessions.length : 0;
          App.start();
        }, plan, paced);
        await o.page.waitForFunction(() => Array.isArray(App._exportSessions) && App._exportSessions.length >= 1
          && (App._pendingSession === 1 || !App._batchRunning), { timeout: 300000, polling: 100 });
        return o.page.evaluate(() => JSON.parse(JSON.stringify({
          plan: App.plan, ctxPlan: App.ctx.plan, hasFreePlan: !!App.ctx.freePlan, state: FreePlan.state == null ? null : 'set',
          bodyClass: document.body.className, tick: App.market.tick, trades: App.market.trades.length,
          llmCalls: App.logger.llmCalls.length, llmParsed: App.logger.llmCalls.filter((c) => c.parsedAction).length,
          planIVPanelShown: getComputedStyle(document.getElementById('panel-planiv')).display !== 'none',
          asset: App.market.assetType.id,
        })));
      };
      const p3 = await run('III', true);
      const p1 = await run('I', false);
      const good = p3.plan === 'III' && p3.ctxPlan === 'III' && !p3.hasFreePlan && p3.state === null && p3.llmCalls > 0 && p3.llmParsed > 0 && !p3.planIVPanelShown
        && /plan-iii/.test(p3.bodyClass) && !/plan-iv/.test(p3.bodyClass) && p3.tick === 1440
        && p1.plan === 'I' && p1.ctxPlan === 'I' && !p1.hasFreePlan && p1.tick === 1440 && p1.trades > 0 && p1.llmCalls === 0 && !/plan-iv/.test(p1.bodyClass)
        && !o.pageErrors.length;
      report.otherPlans = { planIII: p3, planI: p1, pageErrors: o.pageErrors };
      if (!good) ok = false;
      console.log(`other plans: ${good ? 'OK' : 'FAILED'} — Plan III: ${p3.llmCalls} model calls logged, ${p3.llmParsed} with an action, ${p3.trades} trades; Plan I: ${p1.trades} trades, ${p1.llmCalls} model calls; page errors ${o.pageErrors.length}`);
      if (!good) console.log(JSON.stringify(report.otherPlans).slice(0, 1200));
      await o.page.close();
    }
  } finally {
    await browser.close();
  }
  report.allIdentical = ok;
  fs.writeFileSync(path.join(OUT_DIR, 'planiv_validation.json'), JSON.stringify(report, null, 1));
  console.log(ok ? 'ALL CHECKS PASSED' : 'CHECKS FAILED');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
