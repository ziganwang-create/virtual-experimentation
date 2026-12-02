'use strict';

/* =====================================================================
   batch.js — run a grid of cells × seeds with run_session.js.

   Usage:
     node batch.js <grid.json> [--workers 8] [--out <dir>]

   Grid file:
     {
       "name":  "smoke",                       // output file prefix
       "seeds": { "from": 1, "to": 20 },        // or { "list": [1, 5, 9] }
       "base":  { ...config fields for every cell... },   // optional
       "cells": [ { "name": "LD_base", "config": { "preAsset": "linearDeclining" } }, ... ]
     }
   Every cell runs on the same seed list, so cells are paired by seed.
   A cell may not set `seed` itself.

   Output (default dir ../results):
     <name>_rounds.csv    one row per (cell, seed, round)
     <name>_periods.csv   one row per (cell, seed, round, period)
     <name>_manifest.json grid, seeds, code hash, row counts
   Rows are written in (cell order, seed order) whatever the number of
   workers, so the same grid gives byte-identical files.
   ===================================================================== */

const fs   = require('fs');
const path = require('path');
const os   = require('os');
const { Worker, isMainThread, parentPort } = require('worker_threads');

const MAX_WORKERS = 8;

/* ---- CSV ---------------------------------------------------------- */
function csvCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const s = String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const CONFIG_COLS = [
  ['N', c => c.N], ['R', c => c.R], ['r', c => c.r], ['srr', c => c.srr],
  ['preAsset', c => c.preAsset], ['postAsset', c => c.postAsset],
  ['alpha0', c => c.alpha0], ['sigma0', c => c.sigma0], ['omega0', c => c.omega0],
  ['gammaAlpha', c => c.gammaAlpha], ['gammaSigma', c => c.gammaSigma],
  ['betaAnchor', c => c.betas.anchor], ['betaTrend', c => c.betas.trend],
  ['betaDividend', c => c.betas.dividend], ['betaNarrative', c => c.betas.narrative],
  ['applyBias', c => c.applyBias], ['applyNoise', c => c.applyNoise],
  ['riskLoving', c => c.riskMix.loving], ['riskNeutral', c => c.riskMix.neutral], ['riskAverse', c => c.riskMix.averse],
  ['T', c => c.T], ['ticksPerPeriod', c => c.ticksPerPeriod],
  ['transferWeight', c => c.transferWeight], ['omegaSchedule', c => c.omegaSchedule],
  ['sigmaSchedule', c => c.sigmaSchedule], ['omegaFixed', c => c.omegaFixed],
  ['communication', c => c.communication], ['fvObserved', c => c.fvObserved],
  ['enforceReservation', c => c.enforceReservation],
  // endowment variant, appended on 2 December 2026 (empty = site default); earlier output files lack these four columns
  ['cashMin', c => c.cashMin], ['cashMax', c => c.cashMax], ['invMin', c => c.invMin], ['invMax', c => c.invMax],
];
const META_COLS = [
  ['treatmentSize', m => m.treatmentSize], ['transferWeightCoded', m => m.transferWeightCoded],
];
const ROUND_COLS = [
  'round', 'asset', 'isPostReplacement', 'signedPct', 'absPct', 'absMean', 'signedPctOverP',
  'nZeroPriceEntries', 'tradeSignedPct', 'RD', 'RAD', 'meanFV', 'nPeriodsWithTrades', 'nPeriodsNoTrade',
  'nEntries', 'nPriced', 'nUnpriced', 'nTrades', 'volume', 'staleShare',
  'negInvAgentTicks', 'negCashAgentTicks', 'agentTicks', 'shareNovice', 'transferWeightApplied',
  'novAlpha', 'novSigma', 'novOmega', 'vetAlpha', 'vetSigma', 'vetOmega', 'vetKmin', 'vetKmax',
  'reservationRejects',
];
const PERIOD_COLS = [
  'round', 'period', 'asset', 'fv', 'fvTilde', 'vwap', 'lastTradePrice', 'lastPriceEndOfPeriod',
  'volume', 'nTrades', 'tradeSignedMean', 'dividend',
  'priorMeanNovice', 'postMeanNovice', 'nNoviceAgentTicks',
  'priorMeanVet', 'postMeanVet', 'nVetAgentTicks', 'negInvAgentTicks', 'negCashAgentTicks',
];

function roundsHeader() {
  return ['cell', 'seed', 'sessionIndex', ...CONFIG_COLS.map(x => x[0]), ...META_COLS.map(x => x[0]), ...ROUND_COLS].join(',') + '\n';
}
function periodsHeader() {
  return ['cell', 'seed', 'sessionIndex', ...PERIOD_COLS].join(',') + '\n';
}
function toCsv(cellName, res) {
  const c = res.config, m = res.meta;
  const key = [csvCell(cellName), csvCell(c.seed), csvCell(c.sessionIndex)];
  const cfgVals  = CONFIG_COLS.map(x => csvCell(x[1](c)));
  const metaVals = META_COLS.map(x => csvCell(x[1](m)));
  let rounds = '';
  for (const r of res.rounds) {
    rounds += [...key, ...cfgVals, ...metaVals, ...ROUND_COLS.map(k => csvCell(r[k]))].join(',') + '\n';
  }
  let periods = '';
  for (const p of res.periods) {
    periods += [...key, ...PERIOD_COLS.map(k => csvCell(p[k]))].join(',') + '\n';
  }
  return { rounds, periods };
}

/* ---- grid --------------------------------------------------------- */
function expandGrid(grid) {
  if (!grid || typeof grid.name !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(grid.name)) {
    throw new Error('grid.name must be a non-empty string of [A-Za-z0-9_.-]');
  }
  let seeds;
  if (grid.seeds && Array.isArray(grid.seeds.list)) seeds = grid.seeds.list.slice();
  else if (grid.seeds && Number.isInteger(grid.seeds.from) && Number.isInteger(grid.seeds.to)) {
    seeds = [];
    for (let s = grid.seeds.from; s <= grid.seeds.to; s++) seeds.push(s);
  } else throw new Error('grid.seeds must be {from,to} or {list}');
  if (!Array.isArray(grid.cells) || !grid.cells.length) throw new Error('grid.cells must be a non-empty list');
  const names = new Set();
  const tasks = [];
  for (const cell of grid.cells) {
    if (!cell.name || names.has(cell.name)) throw new Error(`cell names must be unique and non-empty (${cell.name})`);
    names.add(cell.name);
    if (cell.config && 'seed' in cell.config) throw new Error(`cell ${cell.name} may not set seed`);
    if (grid.base && 'seed' in grid.base) throw new Error('grid.base may not set seed');
    for (const seed of seeds) {
      const config = Object.assign({}, grid.base || {}, cell.config || {}, { seed });
      if (grid.base && grid.base.betas && cell.config && cell.config.betas) {
        config.betas = Object.assign({}, grid.base.betas, cell.config.betas);
      }
      tasks.push({ idx: tasks.length, cell: cell.name, config });
    }
  }
  return { seeds, tasks };
}

/* ---- worker ------------------------------------------------------- */
if (!isMainThread) {
  const { runSession } = require('./run_session');
  const { loadPlatform } = require('./engine_loader');
  const platform = loadPlatform();
  parentPort.on('message', (task) => {
    if (task === 'exit') { process.exit(0); }
    try {
      const t0 = process.hrtime.bigint();
      const res = runSession(task.config, { platform });
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      const csv = toCsv(task.cell, res);
      parentPort.postMessage({ idx: task.idx, ok: true, rounds: csv.rounds, periods: csv.periods, ms, codeHash: res.meta.codeHash });
    } catch (err) {
      parentPort.postMessage({ idx: task.idx, ok: false, error: String(err && err.stack || err) });
    }
  });
  return;
}

/* ---- main --------------------------------------------------------- */
function parseArgs(argv) {
  const out = { grid: null, workers: MAX_WORKERS, outDir: path.resolve(__dirname, '..', 'results') };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workers') out.workers = parseInt(argv[++i], 10);
    else if (a === '--out') out.outDir = path.resolve(argv[++i]);
    else if (!out.grid) out.grid = a;
    else throw new Error(`unexpected argument ${a}`);
  }
  if (!out.grid) throw new Error('usage: node batch.js <grid.json> [--workers N] [--out dir]');
  out.workers = Math.max(1, Math.min(MAX_WORKERS, out.workers | 0 || MAX_WORKERS));
  return out;
}

function runGrid(gridPath, opts = {}) {
  const grid = JSON.parse(fs.readFileSync(gridPath, 'utf8'));
  const { seeds, tasks } = expandGrid(grid);
  // Validate every config up front so a typo fails before any work.
  const { normalizeConfig } = require('./run_session');
  for (const t of tasks) normalizeConfig(t.config);
  const outDir = opts.outDir || path.resolve(__dirname, '..', 'results');
  fs.mkdirSync(outDir, { recursive: true });
  const nWorkers = Math.max(1, Math.min(MAX_WORKERS, opts.workers || MAX_WORKERS, os.cpus().length, tasks.length));
  const roundsPath  = path.join(outDir, `${grid.name}_rounds.csv`);
  const periodsPath = path.join(outDir, `${grid.name}_periods.csv`);
  const tmpR = roundsPath + '.partial', tmpP = periodsPath + '.partial';
  const fr = fs.openSync(tmpR, 'w'), fp = fs.openSync(tmpP, 'w');
  fs.writeSync(fr, roundsHeader());
  fs.writeSync(fp, periodsHeader());

  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    let next = 0, nextToWrite = 0, done = 0, failed = null;
    const pending = new Map();
    const times = [];
    let codeHash = null;
    const workers = [];
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      for (const w of workers) w.postMessage('exit');
      fs.closeSync(fr); fs.closeSync(fp);
      if (failed) { reject(failed); return; }
      fs.renameSync(tmpR, roundsPath);
      fs.renameSync(tmpP, periodsPath);
      const manifest = {
        grid,
        seeds,
        nCells: grid.cells.length,
        nSessions: tasks.length,
        codeHash,
        files: [path.basename(roundsPath), path.basename(periodsPath)],
      };
      fs.writeFileSync(path.join(outDir, `${grid.name}_manifest.json`), JSON.stringify(manifest, null, 2) + '\n');
      const wall = (Date.now() - t0) / 1000;
      const mean = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
      resolve({ roundsPath, periodsPath, nSessions: tasks.length, wallSeconds: wall, meanSessionMs: mean, workers: nWorkers });
    };
    const dispatch = (w) => {
      if (failed || next >= tasks.length) return false;
      w.postMessage(tasks[next++]);
      return true;
    };
    for (let i = 0; i < nWorkers; i++) {
      const w = new Worker(__filename);
      workers.push(w);
      w.on('message', (msg) => {
        if (!msg.ok) {
          failed = failed || new Error(`task ${msg.idx} (${tasks[msg.idx].cell}, seed ${tasks[msg.idx].config.seed}) failed:\n${msg.error}`);
        } else {
          times.push(msg.ms);
          if (codeHash && codeHash !== msg.codeHash) failed = failed || new Error('code hash differs across workers');
          codeHash = msg.codeHash;
          pending.set(msg.idx, msg);
          while (pending.has(nextToWrite)) {
            const m = pending.get(nextToWrite);
            pending.delete(nextToWrite);
            fs.writeSync(fr, m.rounds);
            fs.writeSync(fp, m.periods);
            nextToWrite++;
          }
        }
        done++;
        if (opts.progress && done % 50 === 0) process.stderr.write(`  ${done}/${tasks.length} sessions\n`);
        if (!dispatch(w) && (done === tasks.length || (failed && done === next))) finish();
      });
      w.on('error', (err) => { failed = failed || err; if (done === next) finish(); });
      dispatch(w);
    }
  });
}

module.exports = { runGrid, expandGrid, toCsv, roundsHeader, periodsHeader };

if (require.main === module) {
  const args = parseArgs(process.argv);
  runGrid(args.grid, { workers: args.workers, outDir: args.outDir, progress: true })
    .then((r) => {
      console.log(`wrote ${r.roundsPath}`);
      console.log(`wrote ${r.periodsPath}`);
      console.log(`${r.nSessions} sessions, ${r.workers} workers, wall ${r.wallSeconds.toFixed(1)} s, mean ${r.meanSessionMs.toFixed(0)} ms per session (per worker)`);
    })
    .catch((err) => { console.error(String(err && err.stack || err)); process.exit(1); });
}
