'use strict';
/* =====================================================================
   batch_llm.js — run a grid of language-model sessions.

     node batch_llm.js <grid.json> --out <dir> --key-file <file>
          [--parallel 8] [--in-flight 32]
          [--max-usd 50 --price-in 0.20 --price-cached 0.02 --price-out 1.25]
          [--only <cell-name-substring>] [--limit <n>] [--mock]

   Grid file:
     { "name": "...", "seeds": {"from": 1, "to": 20},
       "llm":  { "model": "...", ... },                 defaults for every cell
       "cells": [ { "name": "...", "config": {...}, "llm": {"plan": "III", "arm": "coded"} } ] }

   Each session is written to <out>/<grid>/sessions/<cell>__s<seed>.json.gz
   as soon as it ends (rounds, periods, trades, every prompt and answer,
   token counts). A session whose file exists is not run again, so a
   stopped batch can be restarted without paying for it twice. A session
   that was interrupted before it ended is paid for again.

   Every session file carries an experiment identifier: a hash of the
   cell's configuration, the model settings, the platform files, the
   runner files and whether the model was a mock. A file on disk whose
   identifier differs from the one this invocation would produce stops
   the batch: sessions of different experiments are never mixed.
   With --mock the output goes to <out>/<grid>__mock.

   --max-usd is a cap on the grid, not on the invocation, and it is
   enforced per request: run_session_llm.js does not send a request when
   what the grid has spent, what the requests in flight could cost at
   most and what this request could cost at most would together pass
   the cap. What a real-model grid has spent is kept in a ledger beside
   this script (paid_spend_ledger.jsonl, never committed), so the count
   survives a restart, a crash and a change of the output folder. A
   request whose fate is unknown (time-out, network error) is counted
   at its worst case. A new session is started only while the cap
   leaves room for --est-session-usd for it and for every session in
   flight. Prices are the --price-* arguments (dollars per million
   tokens) and must be positive numbers.

   The batch stops, and says why, when the provider serves a second
   model name within the grid, when an answer carries reasoning, or
   when more than one answer in a hundred of a session is cut off by
   the length limit.

   At the end all session files of the grid (not only those selected by
   --only) are assembled into <grid>_rounds.csv, <grid>_periods.csv,
   <grid>_trades.csv and <grid>_manifest.json.

   The key is read from --key-file (or the OPENAI_API_KEY variable) and
   is never written to any output.
   ===================================================================== */
const fs     = require('fs');
const path   = require('path');
const zlib   = require('zlib');
const crypto = require('crypto');
const { runSessionLLM, Limiter, RUNNER_HASH } = require('./run_session_llm');
const { loadPlatform, PLATFORM_DIR } = require('./engine_loader');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseArgs(argv) {
  const a = { grid: null, out: null, keyFile: null, parallel: 8, inFlight: 32, maxUsd: null, priceIn: null, priceCached: null, priceOut: null, estSessionUsd: null, only: null, limit: null, mock: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--out') a.out = argv[++i];
    else if (k === '--key-file') a.keyFile = argv[++i];
    else if (k === '--parallel') a.parallel = +argv[++i];
    else if (k === '--in-flight') a.inFlight = +argv[++i];
    else if (k === '--max-usd') a.maxUsd = +argv[++i];
    else if (k === '--price-in') a.priceIn = +argv[++i];
    else if (k === '--price-cached') a.priceCached = +argv[++i];
    else if (k === '--price-out') a.priceOut = +argv[++i];
    else if (k === '--est-session-usd') a.estSessionUsd = +argv[++i];
    else if (k === '--only') a.only = argv[++i];
    else if (k === '--limit') a.limit = +argv[++i];           // start at most this many sessions now
    else if (k === '--mock') a.mock = true;
    else if (!a.grid) a.grid = k;
    else throw new Error('unknown argument ' + k);
  }
  if (!a.grid || !a.out) throw new Error('usage: node batch_llm.js <grid.json> --out <dir> --key-file <file>');
  if (a.maxUsd != null && (a.priceIn == null || a.priceOut == null)) throw new Error('--max-usd needs --price-in and --price-out');
  const pos = (x) => typeof x === 'number' && Number.isFinite(x) && x > 0;
  for (const k of ['maxUsd', 'priceIn', 'priceCached', 'priceOut', 'estSessionUsd']) {
    if (a[k] != null && !pos(a[k])) throw new Error(`--${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())} must be a positive number`);
  }
  for (const k of ['parallel', 'inFlight']) if (!(Number.isInteger(a[k]) && a[k] >= 1)) throw new Error(k + ' must be a positive integer');
  return a;
}

function costOf(u, a) {
  if (a.priceIn == null || a.priceOut == null) return null;
  const cached = u.cachedTokens || 0;
  const fresh = (u.promptTokens || 0) - cached;
  const pc = a.priceCached != null ? a.priceCached : a.priceIn;
  return (fresh * a.priceIn + cached * pc + (u.completionTokens || 0) * a.priceOut) / 1e6;
}

function csvCell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const s = String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function writeCsv(file, rows) {
  if (!rows.length) { fs.writeFileSync(file, ''); return; }
  const cols = [];
  const seen = new Set();
  for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); cols.push(k); }
  const out = [cols.join(',')];
  for (const r of rows) out.push(cols.map((c) => csvCell(r[c])).join(','));
  fs.writeFileSync(file, out.join('\n') + '\n');
}
const readSession = (file) => JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));

// A mock model for dry runs and for the random-chooser benchmark (no network, no cost).
// Coded arm: uniform choice among the actions the prompt offers, HOLD included.
const h = (s) => crypto.createHash('sha256').update(s).digest().readUInt32BE(0) / 4294967296;
function mockModel(system, user) {
  if (/participant \d+/.test(user)) {
    const fv = parseFloat((user.match(/Fundamental value in this period: (\d+)/) || [0, '50'])[1]);
    const u = h(user), value = Math.max(1, Math.round(fv * (0.9 + 0.2 * h(user + 'v'))));
    if (u < 0.2) return `Reason: mock.\nValue: ${value}\nAction: HOLD\nPrice: 0`;
    return `Reason: mock.\nValue: ${value}\nAction: ${u < 0.6 ? 'BUY' : 'SELL'}\nPrice: ${Math.max(1, Math.round(value * (0.97 + 0.06 * h(user + 'p'))))}`;
  }
  const offered = (user.match(/【You must choose one of the following actions】[\s\S]*?【Your Task】/) || [''])[0];
  const menu = ['BUY_NOW', 'SELL_NOW', 'BID', 'ASK_1', 'HOLD'].filter((x) => new RegExp('\\d\\. ' + x + ':').test(offered));
  return `Reason: mock.\nAction: ${menu[Math.floor(h(user) * menu.length)]}`;
}

// The matched chooser (grid L0m): under the coded menu, pick BID, ASK_1 or HOLD at random with the
// shares that the model showed in the same plan, asset and round. `shares` is { "1": {bid, ask}, ... }
// by round; the rest is HOLD. An action that is not on offer becomes HOLD, as it does for the model.
// The round is counted from the requests: a session sends its requests round by round, `perRound`
// of them in each.
function makeMatchedMock(shares, perRound) {
  let count = 0;
  return (system, user) => {
    const round = Math.floor(count / perRound) + 1;
    count++;
    const s = shares[String(round)] || { bid: 0, ask: 0 };
    const offered = (user.match(/【You must choose one of the following actions】[\s\S]*?【Your Task】/) || [''])[0];
    const on = (x) => new RegExp('\\d\\. ' + x + ':').test(offered);
    const u = h(user + '|matched');
    let pick = u < s.bid ? 'BID' : (u < s.bid + s.ask ? 'ASK_1' : 'HOLD');
    if (pick !== 'HOLD' && !on(pick)) pick = 'HOLD';
    return `Reason: mock.\nAction: ${pick}`;
  };
}

(async () => {
  const a = parseArgs(process.argv.slice(2));
  const grid = JSON.parse(fs.readFileSync(a.grid, 'utf8'));
  const mockGrid = a.mock || (grid.llm && grid.llm.model === 'mock');
  let apiKey = null;
  // A file named NO_PAID_RUNS beside this script forbids every run with a real model, with one
  // exception: a grid that is named, with a cap in US dollars, in paid_run_approvals.json beside this
  // script (a local file, never committed). The cap of the approval is then the most that --max-usd
  // may be, and --max-usd with its prices is compulsory. Nothing is read from a key before this check.
  if (!mockGrid && fs.existsSync(path.join(__dirname, 'NO_PAID_RUNS'))) {
    const apFile = path.join(__dirname, 'paid_run_approvals.json');
    let ap = null;
    if (fs.existsSync(apFile)) {
      try { ap = (JSON.parse(fs.readFileSync(apFile, 'utf8')).approvals || []).find((x) => x && x.grid === grid.name); } catch (e) { ap = null; }
    }
    if (!ap || !(ap.maxUsd > 0)) {
      console.log('STOP: paid runs are switched off (file NO_PAID_RUNS in the replication folder) and this grid has no approval. Nothing was sent.');
      process.exit(4);
    }
    if (a.maxUsd == null || !(a.maxUsd <= ap.maxUsd)) {
      console.log(`STOP: grid ${grid.name} is approved up to $${ap.maxUsd}; give --max-usd at or below that, with --price-in and --price-out. Nothing was sent.`);
      process.exit(4);
    }
    // the approval is for this grid file and for prices at least as high as those it was estimated at
    const gridSha = sha256(fs.readFileSync(a.grid, 'utf8').replace(/\r\n/g, '\n'));
    if (ap.gridSha256 !== gridSha) {
      console.log(`STOP: the approval of grid ${grid.name} is for another version of the grid file (sha256 ${String(ap.gridSha256).slice(0, 12)}..., this file ${gridSha.slice(0, 12)}...). Nothing was sent.`);
      process.exit(4);
    }
    if (!(a.priceIn >= ap.priceIn) || !(a.priceOut >= ap.priceOut) || a.estSessionUsd == null) {
      console.log(`STOP: grid ${grid.name} was approved at prices of ${ap.priceIn} in and ${ap.priceOut} out per million tokens; give --price-in and --price-out at least that high, and --est-session-usd. Nothing was sent.`);
      process.exit(4);
    }
    console.log(`paid run approved for grid ${grid.name}: cap $${ap.maxUsd} (${ap.approvedOn || 'no date'})`);
  }
  if (!mockGrid) {
    const envKey = (grid.llm && grid.llm.provider === 'deepseek') ? process.env.DEEPSEEK_API_KEY : process.env.OPENAI_API_KEY;
    apiKey = a.keyFile ? fs.readFileSync(a.keyFile, 'utf8').trim() : (envKey || '').trim();
    if (!apiKey) throw new Error('no key: give --key-file or set OPENAI_API_KEY (DEEPSEEK_API_KEY for a deepseek grid)');
  }
  // --mock on a grid that names a real model writes to a folder of its own
  const dirName = (a.mock && !(grid.llm && grid.llm.model === 'mock')) ? grid.name + '__mock' : grid.name;
  const dir = path.join(a.out, dirName);
  const sdir = path.join(dir, 'sessions');
  fs.mkdirSync(sdir, { recursive: true });

  // Identifier of the code: the platform files (ai.js included) and the runner files.
  const P0 = loadPlatform({ guardMathRandom: false });
  const aiHash = sha256(fs.readFileSync(path.join(PLATFORM_DIR, 'js', 'ai.js')));
  const codeId = sha256(P0.codeHash + ':' + aiHash + ':' + RUNNER_HASH);
  const expId = (cell, llm) => sha256(JSON.stringify({ config: Object.assign({}, grid.base || {}, cell.config), llm, mock: mockGrid, codeId }));

  const all = [];
  for (const cell of grid.cells) {
    const llm = Object.assign({}, grid.llm || {}, cell.llm || {});
    if (mockGrid) llm.model = 'mock';
    const id = expId(cell, llm);
    for (let s = grid.seeds.from; s <= grid.seeds.to; s++) {
      all.push({ cell: cell.name, seed: s, experimentId: id, config: Object.assign({}, grid.base || {}, cell.config, { seed: s }), llm, file: path.join(sdir, `${cell.name}__s${String(s).padStart(4, '0')}.json.gz`) });
    }
  }
  // seeds in the outer loop, so that a stopped batch has every cell at the same depth
  all.sort((x, y) => x.seed - y.seed);

  // What is on disk: check identifiers, add up what it cost.
  const onDisk = { promptTokens: 0, cachedTokens: 0, completionTokens: 0, reasoningTokens: 0, requests: 0, httpErrors: 0 };
  const foreign = [];
  let nDisk = 0;
  for (const t of all) {
    if (!fs.existsSync(t.file)) continue;
    const p = readSession(t.file);
    if (p.experimentId !== t.experimentId) { foreign.push(path.basename(t.file)); continue; }
    nDisk++;
    for (const k of Object.keys(onDisk)) onDisk[k] += (p.meta.usage && p.meta.usage[k]) || 0;
  }
  if (foreign.length) {
    console.log(`STOP: ${foreign.length} session files in ${sdir} were written by a different experiment (other settings, other code, or a mock). Move them away before running this grid here. First: ${foreign.slice(0, 3).join(', ')}`);
    process.exit(3);
  }
  const tasks = a.only ? all.filter((t) => t.cell.includes(a.only)) : all;
  const todo = tasks.filter((t) => !fs.existsSync(t.file));
  const diskCost = costOf(onDisk, a);
  console.log(`${dirName}: ${all.length} sessions in the grid, ${nDisk} on disk` + (diskCost != null ? ` (estimated $${diskCost.toFixed(2)})` : '') + `, ${todo.length} to run now; parallel ${a.parallel}, requests in flight at most ${a.inFlight}` + (a.maxUsd != null ? `; cap on the grid $${a.maxUsd}` : ''));

  const limiter = new Limiter(a.inFlight);
  const spent = { promptTokens: 0, cachedTokens: 0, completionTokens: 0, reasoningTokens: 0, requests: 0, httpErrors: 0 };
  let done = 0, failed = 0, stopped = false, next = 0, inFlight = 0, discarded = 0, discardedInARow = 0;
  const t0 = Date.now();

  // ---- spending: one budget per grid, checked before every request, remembered in a ledger ----
  const LEDGER = path.join(__dirname, 'paid_spend_ledger.jsonl');
  const ledgerTotal = (name) => {
    if (!fs.existsSync(LEDGER)) return 0;
    let s = 0;
    for (const ln of fs.readFileSync(LEDGER, 'utf8').split('\n')) {
      if (!ln.trim()) continue;
      try { const j = JSON.parse(ln); if (j.grid === name && Number.isFinite(j.usd)) s += j.usd; } catch (e) { /* a damaged line is skipped */ }
    }
    return s;
  };
  let budget = null;
  if (a.maxUsd != null) {
    const before = mockGrid ? 0 : ledgerTotal(grid.name);
    budget = {
      cap: a.maxUsd, spent: before, spentBefore: before, reserved: 0, refused: 0,
      priceIn: a.priceIn, priceCached: a.priceCached != null ? a.priceCached : a.priceIn, priceOut: a.priceOut,
      pending: 0, pendingN: 0,
      onSpend(usd) { this.pending += usd; this.pendingN++; if (this.pendingN >= 20) this.flush(); },
      flush() {
        if (this.pendingN && !mockGrid) fs.appendFileSync(LEDGER, JSON.stringify({ t: new Date().toISOString(), grid: grid.name, usd: +this.pending.toFixed(6), requests: this.pendingN }) + '\n');
        this.pending = 0; this.pendingN = 0;
      },
    };
    process.on('exit', () => budget.flush());
    process.on('SIGINT', () => { budget.flush(); process.exit(130); });
    console.log(`spending cap on grid ${grid.name}: $${a.maxUsd}` + (mockGrid ? ' (mock run: nothing is spent, the count is of what the same traffic would cost)' : `; spent so far by the ledger $${before.toFixed(4)}`));
  }
  const est = a.estSessionUsd != null ? a.estSessionUsd : 0;
  const capReached = () => {
    if (!budget) return false;
    if (budget.refused > 0) return true;
    // room for this session and for every session in flight, each at the estimate
    return budget.spent + budget.reserved + (inFlight + 1) * est > budget.cap;
  };
  const servedSeen = new Set();
  const stopFor = (why) => { if (!stopped) console.log('STOP: ' + why + '. No new session is started.'); stopped = true; };
  const worker = async () => {
    while (true) {
      if (stopped) return;
      if (capReached()) {
        // While other sessions are in flight this worker only steps back: their room is counted at the
        // estimate, and the last of them looks again when it has finished. With none in flight, or once
        // a request has been refused, the batch stops.
        if (budget.refused > 0 || inFlight === 0) stopFor(`the spending cap of $${a.maxUsd} on the grid leaves no room for another session (spent $${budget.spent.toFixed(4)}, requests refused ${budget.refused})`);
        return;
      }
      if (a.limit != null && next >= a.limit) return;
      const i = next++;
      if (i >= todo.length) return;
      const t = todo[i];
      inFlight++;
      try {
        const N = t.config.N || 10, T = t.config.T || 20;
        const mock = t.llm.mockShares ? makeMatchedMock(t.llm.mockShares, N * T) : mockModel;
        const llm = Object.assign({}, t.llm, mockGrid ? { mock, model: 'mock' } : { apiKey });
        const res = await runSessionLLM(t.config, llm, { limiter, budget });
        const u = res.meta.usage;
        for (const k of Object.keys(spent)) spent[k] += u[k] || 0;
        if (budget) budget.flush();
        // stop rules of a real-model grid (the session that triggers one is kept or set aside as usual)
        if (!mockGrid) {
          for (const m of Object.keys(u.servedModels || {})) servedSeen.add(m);
          if (servedSeen.size > 1) stopFor(`the provider served more than one model name within the grid: ${[...servedSeen].join(', ')}`);
          if ((u.reasoningTokens || 0) > 0 || (u.reasoningContent || 0) > 0) stopFor(`answers carried reasoning (${u.reasoningTokens || 0} reasoning tokens, ${u.reasoningContent || 0} answers with reasoning content) although thinking was switched off`);
          const cut = res.rounds.reduce((s, r) => s + (r.llmTruncated || 0), 0), nReq = res.rounds.reduce((s, r) => s + r.llmCalls, 0);
          if (nReq > 0 && cut / nReq > 0.01) stopFor(`${cut} of ${nReq} answers of ${t.cell} s${t.seed} were cut off by the length limit`);
          if ((u.refusedByCap || 0) > 0) stopFor(`${u.refusedByCap} requests of ${t.cell} s${t.seed} were not sent because of the spending cap`);
        }
        const payload = { cell: t.cell, seed: t.seed, experimentId: t.experimentId, config: res.config, meta: res.meta, rounds: res.rounds, periods: res.periods, trades: res.trades, system: res.system, calls: res.calls };
        // A session in which the provider did not answer more than five per cent of the requests
        // (after retries) is an infrastructure failure, not behaviour: it is set aside, not counted,
        // and run again by the next invocation. Answers that arrive but cannot be read stay in the data.
        const nCalls = res.rounds.reduce((s, r) => s + r.llmCalls, 0);
        const nErr = res.rounds.reduce((s, r) => s + r.llmErrors, 0);
        if (nCalls > 0 && nErr / nCalls > 0.05) {
          const fdir = path.join(dir, 'sessions_failed');
          fs.mkdirSync(fdir, { recursive: true });
          fs.writeFileSync(path.join(fdir, path.basename(t.file).replace('.json.gz', `__${Date.now()}.json.gz`)), zlib.gzipSync(JSON.stringify(payload)));
          discarded++; discardedInARow++;
          console.log(`SET ASIDE ${t.cell} s${t.seed}: the provider gave no answer to ${nErr} of ${nCalls} requests; statuses ${JSON.stringify(u.statusCounts)}`);
          if (discardedInARow >= 3) { stopped = true; console.log('three sessions in a row set aside: stopping'); }
          continue;
        }
        discardedInARow = 0;
        const tmp = t.file + '.tmp';
        fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(payload)));
        fs.renameSync(tmp, t.file);
        done++;
        const c = budget ? budget.spent - budget.spentBefore : costOf(spent, a);
        const unusable = res.rounds.reduce((s, r) => s + (r.llmUnusable || 0), 0);
        console.log(`[${new Date().toISOString().slice(11, 19)}] ${done}/${todo.length} ${t.cell} s${t.seed}: RD% ${res.rounds.map((r) => r.RD == null ? 'NA' : (100 * r.RD).toFixed(1)).join(' / ')}; trades ${res.rounds.map((r) => r.nTrades).join('/')}; requests without a decision ${unusable}; tokens in ${u.promptTokens} (cached ${u.cachedTokens}) out ${u.completionTokens}` + (c != null ? `; grid spend $${((budget ? budget.spentBefore : (diskCost || 0)) + c).toFixed(4)}` : ''));
      } catch (err) {
        failed++;
        console.log(`FAILED ${t.cell} s${t.seed}: ${String(err && err.message || err).replace(/sk-[A-Za-z0-9_\-]{8,}/g, '<KEY>').slice(0, 300)}`);
        if (failed >= 5 && done === 0) { stopped = true; console.log('five failures and no success: stopping'); }
      } finally {
        inFlight--;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(a.parallel, Math.max(1, todo.length)) }, worker));

  /* ---- assemble every session of the grid that is on disk ---- */
  const roundRows = [], periodRows = [], tradeRows = [];
  const usage = { promptTokens: 0, cachedTokens: 0, completionTokens: 0, reasoningTokens: 0, requests: 0, httpErrors: 0 };
  const perCell = {};
  const served = {};
  let nOnDisk = 0;
  for (const t of all) {
    if (!fs.existsSync(t.file)) continue;
    const p = readSession(t.file);
    if (p.experimentId !== t.experimentId) continue;
    nOnDisk++;
    perCell[t.cell] = (perCell[t.cell] || 0) + 1;
    for (const k of Object.keys(usage)) usage[k] += (p.meta.usage && p.meta.usage[k]) || 0;
    for (const c of p.calls) { const m = c.usage && c.usage.served_model; if (m) served[m] = (served[m] || 0) + 1; }
    const head = { cell: t.cell, seed: t.seed, N: p.config.N, R: p.config.R, r: p.config.r, srr: p.config.srr, preAsset: p.config.preAsset, postAsset: p.config.postAsset, T: p.config.T, ticksPerPeriod: p.config.ticksPerPeriod };
    for (const r of p.rounds) roundRows.push(Object.assign({}, head, r));
    for (const r of p.periods) periodRows.push(Object.assign({ cell: t.cell, seed: t.seed }, r));
    for (const r of p.trades) tradeRows.push(Object.assign({ cell: t.cell, seed: t.seed }, r));
  }
  writeCsv(path.join(dir, `${grid.name}_rounds.csv`), roundRows);
  writeCsv(path.join(dir, `${grid.name}_periods.csv`), periodRows);
  writeCsv(path.join(dir, `${grid.name}_trades.csv`), tradeRows);
  const manifest = {
    grid: Object.assign({}, grid), mock: mockGrid, codeId, runnerHash: RUNNER_HASH, platformCodeHash: P0.codeHash, aiFileHash: aiHash,
    sessionsInGrid: all.length, sessionsOnDisk: nOnDisk, sessionsPerCell: perCell, servedModels: served,
    usageOnDisk: usage, estimatedCostOnDisk: costOf(usage, a), prices: { in: a.priceIn, cached: a.priceCached, out: a.priceOut },
    thisInvocation: { ran: done, failed, setAside: discarded, wallSeconds: Math.round((Date.now() - t0) / 1000), usage: spent, estimatedCost: costOf(spent, a), stopped,
      budget: budget ? { cap: budget.cap, spentBeforeByLedger: budget.spentBefore, spentNow: budget.spent - budget.spentBefore, requestsRefused: budget.refused } : null },
    written: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dir, `${grid.name}_manifest.json`), JSON.stringify(manifest, null, 1));
  console.log(`assembled ${nOnDisk} sessions -> ${dir}; this invocation: ran ${done}, failed ${failed}, ${manifest.thisInvocation.wallSeconds} s` + (manifest.estimatedCostOnDisk != null ? `; estimated cost of the grid so far $${manifest.estimatedCostOnDisk.toFixed(2)}` : ''));
})().catch((e) => { console.error(String(e && e.stack || e).replace(/sk-[A-Za-z0-9_\-]{8,}/g, '<KEY>')); process.exit(1); });
