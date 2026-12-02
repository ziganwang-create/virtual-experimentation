'use strict';
/* Do Node's and Chrome's Math.sin / Math.cos / Math.log / Math.sqrt / Math.exp
 * return the same double for the same argument? Arguments are drawn with the
 * platform's own mulberry32 so the set is reproducible. Runs Chrome headless on
 * about:blank with every request blocked. */
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function fnBody() {
  function makeRNG(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rng = makeRNG(12345);
  const n = 200000;
  const out = { sin: [], cos: [], log: [], sqrt: [], exp: [] };
  for (let i = 0; i < n; i++) {
    const u = rng(), v = rng();
    out.cos.push(Math.cos(2 * Math.PI * v));
    out.log.push(Math.log(u < 1e-12 ? 1e-12 : u));
    out.sqrt.push(Math.sqrt(-2 * Math.log(u < 1e-12 ? 1e-12 : u)));
    out.sin.push(Math.sin((2 * Math.PI / 10) * (i % 21)));
    out.exp.push(Math.exp(-0.3 * (i % 11)));
  }
  return out;
}

(async () => {
  const node = fnBody();
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] });
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', r => (r.url().startsWith('about:') ? r.continue() : r.abort()));
  await page.goto('about:blank');
  const chrome = await page.evaluate(`(${fnBody.toString()})()`);
  const version = await browser.version();
  await browser.close();
  const res = { node: process.version, chrome: version };
  for (const k of Object.keys(node)) {
    let diff = 0, maxRel = 0, example = null;
    for (let i = 0; i < node[k].length; i++) {
      if (node[k][i] !== chrome[k][i]) {
        diff++;
        const rel = Math.abs(node[k][i] - chrome[k][i]) / Math.abs(node[k][i]);
        if (rel > maxRel) { maxRel = rel; example = { i, node: node[k][i], chrome: chrome[k][i] }; }
      }
    }
    res[k] = { n: node[k].length, nDiffer: diff, maxRelDiff: maxRel, example };
  }
  console.log(JSON.stringify(res, null, 1));
})().catch(e => { console.error(e); process.exit(1); });
