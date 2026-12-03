'use strict';
/* One Plan IV session run on the page with a provider's model.  THIS SPENDS MONEY.

   The page (its served address, or platform/index.html on disk) is opened in headless Chrome with
   the browser's ordinary rules in force: nothing is intercepted, so the requests are the ones a
   visitor's browser would send. The script clicks Plan IV, fills the panel, types the key, presses
   Start once and waits for the session to end. The key is read from a file, typed into the page's
   key field and never written anywhere by this script.

   Guards, all before a request with the key is sent:
     - an entry { "page": <name>, "maxUsd": x } in paid_run_approvals.json beside this script (a local
       file, never committed), written after the author has agreed to this session and amount;
     - the cap typed into the page is what that approval leaves after the local ledger
       (paid_spend_ledger.jsonl); the page itself then refuses any request that could pass it;
     - a request with a made-up key is sent first from the page to the provider's address: it must be
       refused by the provider (so the address is reachable from the browser and nothing is charged).

   Usage:
     node page_session_real.js --name <approval name> --url <page address> --key-file <path>
          --out <folder for the record> [--market falling|flat|rising] [--value-given 1|0]
          [--consensus 0|1] [--variant lab|plain] [--seed 1] [--srr 0.5] [--shots <folder>]

   With --mock 1 the script is rehearsed at no cost: requests to the provider's address are answered
   inside the browser by a fixed stand-in, no approval and no key file are read, nothing is written
   to the ledger, and nothing reaches the provider.
*/
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const puppeteer = require('puppeteer-core');

function args() {
  const a = { market: 'falling', 'value-given': '1', consensus: '0', variant: 'lab', seed: '1', srr: '0.5' };
  for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
  if (a.mock === '1') a['key-file'] = a['key-file'] || '(none)';
  for (const k of ['name', 'url', 'key-file', 'out']) if (!a[k]) { console.error('missing --' + k); process.exit(2); }
  return a;
}

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const LEDGER = path.join(__dirname, 'paid_spend_ledger.jsonl');
const ledgerTotal = (name) => !fs.existsSync(LEDGER) ? 0 : fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter((x) => x && x.grid === name).reduce((s, x) => s + (x.usd || 0), 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const a = args();
  const cell = { market: a.market, valueGiven: a['value-given'] !== '0', consensus: a.consensus === '1', variant: a.variant, seed: Number(a.seed), srr: Number(a.srr) };

  // ---- the approval ----
  const MOCK = a.mock === '1';
  let ap = MOCK ? { maxUsd: 1000 } : null;
  if (!MOCK) try { ap = (JSON.parse(fs.readFileSync(path.join(__dirname, 'paid_run_approvals.json'), 'utf8')).approvals || []).find((x) => x && x.page === a.name); } catch (e) { ap = null; }
  if (!ap || !(ap.maxUsd > 0)) { console.log(`STOP: no approval named ${a.name} in paid_run_approvals.json. Nothing was sent.`); process.exit(3); }
  const before = MOCK ? 0 : ledgerTotal(a.name);
  const left = ap.maxUsd - before;
  console.log(`approval ${a.name}: cap $${ap.maxUsd}; spent so far by the ledger $${before.toFixed(4)}; the page's cap is set to $${left.toFixed(4)}`);
  if (left <= 0) { console.log('STOP: the approval is used up. Nothing was sent.'); process.exit(3); }
  const key = MOCK ? 'mock-key' : fs.readFileSync(a['key-file'], 'utf8').trim();
  if (!key) { console.log('STOP: the key file is empty.'); process.exit(3); }
  fs.mkdirSync(a.out, { recursive: true });
  if (a.shots) fs.mkdirSync(a.shots, { recursive: true });

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-first-run', '--disable-extensions'] });
  let exitCode = 0;
  try {
    const page = await browser.newPage();
    const hosts = {}, pageErrors = [], consoleErrors = [], failed = [];
    page.on('request', (r) => { try { const h = new URL(r.url()).host || '(file)'; hosts[h] = (hosts[h] || 0) + 1; } catch (e) { /* not an address */ } });
    page.on('requestfailed', (r) => { let h = '?'; try { h = new URL(r.url()).host; } catch (e) { /* keep ? */ } failed.push(h + ' :: ' + (r.failure() && r.failure().errorText)); });
    page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e).slice(0, 300)));
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
    if (MOCK) {
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        let host = ''; try { host = new URL(req.url()).host; } catch (e) { /* not an address */ }
        if (host !== 'api.deepseek.com') return req.continue();
        const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
        if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: cors });
        if (/not-a-key/.test(req.headers().authorization || '')) return req.respond({ status: 401, headers: cors, contentType: 'application/json', body: '{"error":"stand-in refusal"}' });
        const n = (req.postData() || '').length;
        const lines = n % 5 === 0 ? ['Value: 52', 'Action: HOLD'] : (n % 2 ? ['Value: 50', 'Action: BUY', 'Price: 51'] : ['Value: 50', 'Action: SELL', 'Price: 49']);
        const text = lines.join(String.fromCharCode(10));
        return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ model: 'stand-in', choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: Math.ceil(n / 4), completion_tokens: 12 } }) });
      });
    }
    await page.setViewport({ width: 1500, height: 1000, deviceScaleFactor: 1 });
    await page.goto(a.url, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => window.App && App.engine && App.market && typeof FreePlan !== 'undefined', { timeout: 60000 });

    // ---- the panel, without the key ----
    const setup = await page.evaluate((cell, cap) => {
      document.querySelector('.plan-btn[data-plan="IV"]').click();
      const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
      const check = (id, v) => { const el = document.getElementById(id); el.checked = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
      set('fp-market', cell.market);
      check('fp-value-given', cell.valueGiven);
      check('fp-consensus', cell.consensus);
      set('fp-variant', cell.variant);
      set('fp-cap', String(cap));
      // The share of new traders in the replacement round and the seed are fixed, so that the session
      // can be laid beside the runner's session of the same design and seed. The pace of the display
      // is set to its fastest; the engine waits for every period's answers whatever the pace.
      App.sessionRates = new Array(10).fill(cell.srr);
      App.config.tickInterval = 0;
      App.config.ticksPerFrame = 1e9;
      App._rollSeed = function () { return cell.seed; };
      return { provider: App.aiConfig.provider, model: App.aiConfig.model, typedEndpoint: (App.aiConfig.endpoint || ''), defaultEndpoint: AI.getDefaultEndpoint(App.aiConfig.provider),
        cap: FreePlan.settings.capUsd, prices: [FreePlan.settings.priceIn, FreePlan.settings.priceCached, FreePlan.settings.priceOut], href: location.href };
    }, cell, Math.floor(left * 10000) / 10000);
    console.log('page:', JSON.stringify(setup));
    if (setup.provider !== 'deepseek' || setup.typedEndpoint || !/^https:\/\/api\.deepseek\.com\//.test(setup.defaultEndpoint)) {
      console.log('STOP: the page would not send to the provider\'s own address. Nothing was sent.'); process.exit(3);
    }

    // ---- is the provider's address reachable from this page? (made-up key: refused, nothing charged) ----
    const probe = await page.evaluate(async (endpoint) => {
      try {
        const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer not-a-key' }, body: JSON.stringify({ model: 'deepseek-flash', messages: [{ role: 'user', content: 'x' }], max_tokens: 1 }) });
        return { status: r.status, text: (await r.text()).slice(0, 160) };
      } catch (e) { return { error: String(e).slice(0, 200) }; }
    }, setup.defaultEndpoint);
    console.log('reachability (made-up key):', JSON.stringify(probe));
    if (probe.status !== 401) { console.log('STOP: the provider\'s address did not answer a made-up key with a refusal (401). Nothing was sent with the real key.'); process.exit(4); }

    // ---- the key, and Start ----
    await page.evaluate((k) => { const el = document.getElementById('ai-key-iv'); el.value = k; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, key);
    const t0 = Date.now();
    const started = await page.evaluate(() => { App.start(); return { running: !!App._batchRunning, status: document.getElementById('ai-status-iv').textContent, seed: App.seed, plan: App.plan }; });
    console.log('started:', JSON.stringify(started));

    let last = -1, stall = 0, done = false;
    while (!done) {
      await sleep(10000);
      const p = await page.evaluate(() => ({
        finished: FreePlan.finished.length, requests: FreePlan.budget.requests, spent: FreePlan.budget.spent, refused: FreePlan.budget.refused,
        errors: FreePlan.state ? FreePlan.state.calls.filter((c) => c.error).length : null, calls: FreePlan.state ? FreePlan.state.calls.length : null,
        cap: FreePlan.state ? !!FreePlan.state.capReached : null, running: !!App._batchRunning, pending: App._pendingSession,
        round: App.market.round, period: App.market.period, status: document.getElementById('ai-status-iv').textContent.slice(0, 160),
      }));
      console.log(`[${Math.round((Date.now() - t0) / 1000)} s] round ${p.round} period ${p.period}; answers recorded ${p.calls}, with an error ${p.errors}; requests counted ${p.requests}, not sent ${p.refused}; page count $${p.spent.toFixed(4)}${p.cap ? '; CAP REACHED' : ''}`);
      if (p.finished >= 1) done = true;
      else if (p.cap) { console.log('the page stopped at its cap: ' + p.status); done = true; exitCode = 5; }
      else if (p.calls === last) { stall++; if (stall >= 30) { console.log('STOP: no new answer for five minutes. status: ' + p.status); done = true; exitCode = 6; } }
      else { stall = 0; last = p.calls; }
    }
    const wallMs = Date.now() - t0;

    // ---- what the page holds at the end ----
    const res = await page.evaluate(() => JSON.parse(JSON.stringify({
      record: FreePlan.finished[0] || null,
      partial: FreePlan.finished[0] ? null : (FreePlan.state ? { calls: FreePlan.state.calls.length, errors: FreePlan.state.calls.filter((c) => c.error).slice(0, 5).map((c) => ({ status: c.status, error: String(c.error).slice(0, 200) })) } : null),
      budget: FreePlan.budget, status: document.getElementById('ai-status-iv').textContent,
      table: document.getElementById('fp-results').innerText, spend: document.getElementById('fp-spend').textContent,
      exportHasPlanIV: !!(App._exportSessions && App._exportSessions[0] && App._exportSessions[0].planIV),
      seed: App.seed, treatmentSize: App.ctx.treatmentSize, assetId: App.market.assetType.id, trades: App.market.trades.length,
      userAgent: navigator.userAgent,
    })));
    console.log('\n' + res.table + '\n' + res.spend + '\nstatus: ' + res.status);

    // the local ledger: the page's own count at the prices typed in
    if (!MOCK) fs.appendFileSync(LEDGER, JSON.stringify({ t: new Date().toISOString(), grid: a.name, usd: Number(res.budget.spent.toFixed(6)), requests: res.budget.requests }) + '\n');

    // ---- the Download button of the page ----
    let downloaded = null;
    if (res.record) {
      const cdp = await page.createCDPSession();
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: path.resolve(a.out) });
      const seen = new Set(fs.readdirSync(a.out));
      await page.evaluate(() => document.getElementById('fp-download').click());
      for (let i = 0; i < 40 && !downloaded; i++) { await sleep(500); downloaded = fs.readdirSync(a.out).find((f) => !seen.has(f) && /^plan_iv_sessions_.*\.json$/.test(f)) || null; }
    }

    // ---- pictures ----
    if (a.shots && res.record) {
      const shot = async (sel, file) => { const el = await page.$(sel); if (el) { await el.evaluate((e) => e.scrollIntoView({ block: 'start' })); await sleep(400); await el.screenshot({ path: path.join(a.shots, file) }); } };
      await shot('#panel-planiv', `page_session_${a.name}_table3.png`);
      await page.evaluate(() => window.scrollTo(0, 0)); await sleep(400);
      await page.screenshot({ path: path.join(a.shots, `page_session_${a.name}_top.png`) });
    }

    // ---- the record ----
    const stem = `${a.name}__${cell.market}_${cell.valueGiven ? 'given' : 'withheld'}${cell.consensus ? '_consensus' : ''}_${cell.variant}__s${String(cell.seed).padStart(4, '0')}`;
    const out = {
      what: 'One Plan IV session run on the page with a provider\'s model (replication/page_session_real.js).',
      name: a.name, cell, pageAddress: setup.href, provider: setup.provider, model: setup.model, endpoint: setup.defaultEndpoint,
      startedAt: new Date(t0).toISOString(), wallMs, userAgent: res.userAgent,
      reachabilityProbe: probe, requestsByHost: hosts, failedRequests: failed.slice(0, 50), nFailedRequests: failed.length,
      pageErrors, consoleErrors: consoleErrors.slice(0, 50), nConsoleErrors: consoleErrors.length,
      pageBudget: res.budget, pricesTyped: setup.prices, capTyped: setup.cap, statusLine: res.status, spendLine: res.spend, table3: res.table,
      exportHasPlanIV: res.exportHasPlanIV, newTradersInReplacementRound: res.treatmentSize, assetId: res.assetId, nTrades: res.trades,
      downloadedFile: downloaded, partial: res.partial, record: res.record,
    };
    const file = path.join(a.out, stem + '.json.gz');
    fs.writeFileSync(file, zlib.gzipSync(Buffer.from(JSON.stringify(out))));
    console.log(`\nrecord: ${file}\ndownload button: ${downloaded || 'no file'}\nwall time ${Math.round(wallMs / 1000)} s; requests by host ${JSON.stringify(hosts)}; failed requests ${failed.length}; page errors ${pageErrors.length}; console errors ${consoleErrors.length}`);
    if (!res.record && !exitCode) exitCode = 7;
  } finally {
    await browser.close();
  }
  process.exit(exitCode);
})().catch((e) => { console.error('FAILED', e && e.stack || e); process.exit(1); });
