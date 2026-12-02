'use strict';
/* Mechanics test of run_session_llm.js with a mock model: no network, no cost.
 *
 *   node test_llm_mock.js
 *
 * The mock answers from a hash of the prompt, so the test is deterministic.
 * Checks, for each arm: the session finishes; one request per trader and
 * period (N x T x R); every answer is parsed; trades occur on the first tick
 * of a period only; a rerun gives the same result; the share of new traders
 * by round is 1, 0, 0, 0.5. For the free arm: the reference value of the
 * three markets (falling 100..5, flat 50, rising 5..100), the dividends and
 * charges, and the earnings line with the buy-back. Then the parser on the
 * answer formats a model is likely to produce. */
const crypto = require('crypto');
const { runSessionLLM, parseFree } = require('./run_session_llm');

const h = (s) => crypto.createHash('sha256').update(s).digest().readUInt32BE(0) / 4294967296;

const mockCoded = (system, user) => {
  const u = h(user);
  const offered = (user.match(/【You must choose one of the following actions】[\s\S]*?【Your Task】/) || [''])[0];
  const menu = ['BUY_NOW', 'SELL_NOW', 'BID', 'ASK_1'].filter((a) => new RegExp('\\d\\. ' + a + ':').test(offered));
  const pick = u < 0.15 || !menu.length ? 'HOLD' : menu[Math.floor(h(user + 'x') * menu.length)];
  return `Reason: mock.\nAction: ${pick}`;
};
const mockFree = (system, user) => {
  const fv = parseFloat((user.match(/Fundamental value in this period: (\d+)/) || [0, '50'])[1]);
  const u = h(user), v = h(user + 'v');
  const value = Math.max(1, Math.round(fv * (0.9 + 0.2 * v)));
  if (u < 0.2) return `Reason: the fundamental value: ${fv + 7} is quoted here to test the parser.\nValue: ${value}\nAction: HOLD\nPrice: 0`;
  const buy = u < 0.6;
  const price = Math.max(1, Math.round(value * (0.97 + 0.06 * h(user + 'p'))));
  return `Reason: mock.\nValue: ${value}\nAction: ${buy ? 'BUY' : 'SELL'}\nPrice: ${price}`;
};

(async () => {
  let ok = true;
  const check = (cond, msg) => { if (!cond) { ok = false; console.log('  FAIL: ' + msg); } };
  const cases = [
    { arm: 'coded', plan: 'II', mock: mockCoded, asset: 'linearDeclining' },
    { arm: 'coded', plan: 'III', mock: mockCoded, asset: 'linearGrowth' },
    { arm: 'free', plan: 'III', mock: mockFree, market: 'falling' },
    { arm: 'free', plan: 'III', mock: mockFree, market: 'flat' },
    { arm: 'free', plan: 'III', mock: mockFree, market: 'rising' },
    { arm: 'free', plan: 'III', mock: mockFree, market: 'rising', promptVariant: 'plain' },
  ];
  for (const c of cases) {
    const cfg = { seed: 3, preAsset: c.asset || 'linearDeclining' };
    const llm = { plan: c.plan, arm: c.arm, model: 'mock', mock: c.mock, market: c.market, promptVariant: c.promptVariant };
    const a = await runSessionLLM(cfg, llm);
    const b = await runSessionLLM(cfg, llm);
    const N = a.config.N, T = a.config.T, R = a.config.R;
    console.log(`${c.arm} / Plan ${c.plan} / ${c.market || c.asset}${c.promptVariant ? ' / ' + c.promptVariant : ''}`);
    check(a.calls.length === N * T * R, `requests ${a.calls.length}, expected ${N * T * R}`);
    check(a.calls.every((x) => x.response && !x.error), 'a request has no answer');
    check(a.rounds.every((r) => r.llmUnusable === 0), 'an answer gave no decision');
    check(a.trades.length > 0, 'no trade');
    check(a.trades.every((t) => (t.tick - 1) % a.config.ticksPerPeriod === 0), 'a trade happened after the first tick of a period');
    check(JSON.stringify(a.rounds) === JSON.stringify(b.rounds) && JSON.stringify(a.trades) === JSON.stringify(b.trades), 'a rerun differs');
    check(a.rounds.map((r) => r.shareNovice).join(',') === '1,0,0,0.5', 'share of new traders by round is ' + a.rounds.map((r) => r.shareNovice).join(','));
    const fv = {};
    for (const p of a.periods) fv[p.round + '|' + p.period] = p.fv;
    const dev = a.trades.map((t) => t.price / fv[t.round + '|' + t.period] - 1);
    console.log('  requests', a.calls.length, '| trades', a.trades.length, '| trade price / reference value - 1: min', Math.min(...dev).toFixed(3), 'max', Math.max(...dev).toFixed(3),
      '| RD by round', a.rounds.map((r) => (100 * r.RD).toFixed(1)).join(' / '));
    if (c.arm === 'free') {
      const path = a.periods.filter((p) => p.round === 2).map((p) => p.fv);
      const want = c.market === 'falling' ? path.map((_, i) => 5 * (T - i)) : c.market === 'flat' ? path.map(() => 50) : path.map((_, i) => 5 * (i + 1));
      check(JSON.stringify(path) === JSON.stringify(want), 'reference value path is ' + path.join(','));
      const divs = [...new Set(a.periods.map((p) => p.dividend))].sort((x, y) => x - y).join(',');
      const wantDivs = c.market === 'falling' ? '0,10' : c.market === 'flat' ? '-5,5' : '-10,0';
      check(divs === wantDivs, 'dividends are ' + divs);
      const last = a.calls.find((x) => x.round === 2 && x.period === 3);
      const K = c.market === 'falling' ? 0 : c.market === 'flat' ? 50 : 5 * (T + 1);
      check(a.meta.llm.buyBack === K, 'buy-back is ' + a.meta.llm.buyBack);
      check(/Your earnings in that round/.test(last.user) && (K === 0 || new RegExp(`bought back at ${K} cents each`).test(last.user)), 'the earnings line of an earlier round is missing or has the wrong buy-back');
      check(/Amount paid \(or, if negative, charged\) per share after each period: p1 -?\d+, p2 -?\d+\./.test(last.user), 'the dividend line is missing');
      check(/Your own trades: /.test(last.user), 'the own-trades line is missing');
      check((c.promptVariant === 'plain') === !/laboratory|experiment|participant/.test(a.system + last.user), 'the wording of the prompt variant is wrong');
      // the mock quotes another number after "fundamental value:" inside the Reason of its HOLD answers;
      // an anchored parser must not take it for the stated value
      const holds = a.calls.filter((x) => /Action: HOLD/.test(x.response));
      check(holds.length > 0 && holds.every((x) => x.parsed.value === parseFloat(x.response.match(/\nValue: (\d+)/)[1])), 'the parser took a number from the Reason');
      console.log('  stated value against the value, by round (RD-style, %):', a.rounds.map((r) => (100 * r.valueRD).toFixed(2)).join(', '),
        '| quote midpoint RD:', a.rounds.map((r) => (100 * r.quoteMidRD).toFixed(2)).join(', '));
    }
  }
  // parser
  const P = [
    ['Reason: a.\nValue: 20\nAction: BUY\nPrice: 20', { action: 'BUY', price: 20, value: 20, usable: true }],
    ['**Reason**: a\n**Value**: 1,250\n**Action**: SELL\n**Price**: 1,000', { action: 'SELL', price: 1000, value: 1250, usable: true }],
    ['Reason: a\nValue: 0\nAction: HOLD\nPrice: 0', { action: 'HOLD', price: 0, value: 0, usable: true }],
    ['Reason: x\nAction: BUY', { action: 'BUY', price: null, value: null, usable: false }],
    ['Reason: fundamental value: 95 and the last trade price: 97.\nValue: 92\nAction: BUY\nPrice: 90', { action: 'BUY', price: 90, value: 92, usable: true }],
    ['Value: ~95 cents\nAction: **BUY**\nPrice: $95', { action: 'BUY', price: 95, value: 95, usable: true }],
    ['- Value: 40\n- Action: sell\n- Price: 41 cents', { action: 'SELL', price: 41, value: 40, usable: true }],
    ['no action here', null],
  ];
  for (const [text, want] of P) {
    const p = parseFree(text);
    const got = p && { action: p.action, price: p.price, value: p.value, usable: p.usable };
    check(JSON.stringify(got) === JSON.stringify(want), `parser: ${JSON.stringify(text)} -> ${JSON.stringify(got)}`);
  }
  console.log(ok ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
