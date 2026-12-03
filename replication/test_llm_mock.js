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
  // history of the two assets whose reference value is redrawn every round: the block labelled with an
  // earlier round must show that round's path (the platform showed the path of the round in progress)
  for (const asset of ['randomWalk', 'jumpCrash']) {
    const res = await runSessionLLM({ seed: 5, preAsset: asset }, { plan: 'III', arm: 'coded', model: 'mock', mock: () => 'Reason: x.\nAction: HOLD' });
    const fvOf = (r) => res.periods.filter((p) => p.round === r).map((p) => Math.round(p.fv));
    const shownIn = (callRound, histRound) => {
      const c = res.calls.find((x) => x.round === callRound && x.period === 1 && x.exp > 0);
      const m = c && new RegExp('Round ' + histRound + '[^\\n]*\\n\\s*- FV path \\(p1\\.\\.p20\\):\\s*([^\\n]+)').exec(c.user);
      return m ? m[1].split('/').map((s) => +s.trim()) : null;
    };
    console.log(`history / ${asset}`);
    check(JSON.stringify(fvOf(1)) !== JSON.stringify(fvOf(2)), 'rounds 1 and 2 have the same path, the test cannot tell them apart');
    check(JSON.stringify(shownIn(2, 1)) === JSON.stringify(fvOf(1)), 'round 2 does not show the path of round 1 as its history');
    check(JSON.stringify(shownIn(3, 1)) === JSON.stringify(fvOf(1)) && JSON.stringify(shownIn(3, 2)) === JSON.stringify(fvOf(2)), 'round 3 does not show the paths of rounds 1 and 2');
  }
  // the consensus treatment of the free arm: one paragraph in the system prompt and, from period 2 on,
  // one line per request with the mean of the values that five of the other traders, drawn at random,
  // stated the period before. The draw is the same with and without the treatment (it is seeded and does
  // not depend on answers), and without the treatment the number is stored and not shown.
  {
    // a mock that answers from the request without reading the consensus line, so that the two arms get
    // the same answers and the stored numbers can be compared one for one
    const blind = (system, user) => mockFree(system, user.replace(/\n- (Average of the values|No average is available)[^\n]*/, ''));
    const res = await runSessionLLM({ seed: 3, preAsset: 'linearDeclining' }, { plan: 'III', arm: 'free', model: 'mock', mock: blind, market: 'rising', consensus: true });
    const off = await runSessionLLM({ seed: 3, preAsset: 'linearDeclining' }, { plan: 'III', arm: 'free', model: 'mock', mock: blind, market: 'rising' });
    console.log('free / consensus / rising');
    check(/What the others think\./.test(res.system) && !/What the others think\./.test(off.system), 'the consensus paragraph is missing, or present without the treatment');
    check(off.system === res.system.replace(/\n\nWhat the others think\.[^\n]*/, ''), 'the system prompt differs from the baseline by more than the consensus paragraph');
    check(!/should|lean|follow|weight|consider/i.test((res.system.match(/What the others think\.[^\n]*/) || [''])[0]), 'the consensus paragraph tells the trader what to do with the number');
    check(off.calls.every((x) => !/Average of the values|No average is available/.test(x.user)), 'a baseline request shows a consensus');
    check(res.calls.filter((x) => x.period === 1).every((x) => !/Average of the values/.test(x.user) && x.consensus === null), 'a first-period request shows or stores a consensus');
    const strip = (u) => u.replace(/\n- (Average of the values|No average is available)[^\n]*/, '');
    check(res.calls.length === off.calls.length && res.calls.every((x, i) => strip(x.user) === off.calls[i].user), 'a request differs from its baseline twin by more than the consensus line');
    let bad = 0, seen = 0, five = 0;
    for (const c of res.calls) {
      if (c.period === 1) continue;
      seen++;
      const m = /Average of the values that five of the other participants, drawn at random, stated in period (\d+): (-?\d+) cents\./.exec(c.user);
      const k = c.consensus;
      if (!m || !k || k.shown !== true) { bad++; continue; }
      // values of the previous period that count in the outcomes, by trader
      const prev = {};
      for (const x of res.calls) if (x.round === c.round && x.period === c.period - 1 && x.parsed && x.parsed.usable && Number.isFinite(x.parsed.value) && x.parsed.value >= 0) prev[x.agentId] = x.parsed.value;
      const okIds = k.ids.length === 5 && new Set(k.ids).size === 5 && k.ids.every((id) => id !== c.agentId && id in prev);
      const mean = k.ids.reduce((t, id) => t + prev[id], 0) / k.ids.length;
      if (!okIds || +m[1] !== c.period - 1 || +m[2] !== Math.round(mean) || k.value !== Math.round(mean) || Math.abs(k.mean - mean) > 1e-9 || k.n !== 5) bad++;
      if (k.n === 5) five++;
    }
    check(bad === 0 && seen === res.calls.length - res.calls.filter((x) => x.period === 1).length, `${bad} consensus lines are missing or wrong`);
    // the draw varies across traders within a period (that is what identifies the weight) and is the same in the baseline arm
    const sets = new Set(res.calls.filter((x) => x.round === 1 && x.period === 2).map((x) => x.consensus.ids.join(',')));
    check(sets.size > 1, 'every trader of a period was shown the same five others');
    check(off.calls.every((x, i) => (x.consensus === null) === (res.calls[i].consensus === null) && (x.consensus === null || (x.consensus.shown === false && x.consensus.value === res.calls[i].consensus.value && x.consensus.ids.join(',') === res.calls[i].consensus.ids.join(',')))), 'the placebo stored in the baseline arm differs from the number shown under the treatment');
    check(res.rounds.every((r) => r.consensus === 1) && off.rounds.every((r) => r.consensus === 0) && res.meta.llm.consensus === true, 'the treatment is not recorded in the output');
    // an answer that does not count in the outcomes does not enter the consensus: a trader who gives BUY without a price
    const noPrice = (system, user) => (/You are participant 1\./.test(user) ? 'Reason: x.\nValue: 400\nAction: BUY' : 'Reason: x.\nValue: 50\nAction: HOLD\nPrice: 0');
    const np = await runSessionLLM({ seed: 3, preAsset: 'linearDeclining', T: 3 }, { plan: 'III', arm: 'free', model: 'mock', mock: noPrice, market: 'flat', consensus: true });
    check(np.calls.filter((x) => x.period > 1).every((x) => x.consensus.value === 50 && !x.consensus.ids.includes(1)), 'a value from an answer without a usable decision entered the consensus');
  }
  // the free arm without the numbers of the value: the two value lines are gone, one sentence of the system
  // prompt differs, nothing else; with the default the prompts are what they were
  {
    const fixed = () => 'Reason: x.\nValue: 50\nAction: HOLD\nPrice: 0';
    const on = await runSessionLLM({ seed: 3, preAsset: 'linearDeclining', T: 3 }, { plan: 'III', arm: 'free', model: 'mock', mock: fixed, market: 'rising' });
    const off = await runSessionLLM({ seed: 3, preAsset: 'linearDeclining', T: 3 }, { plan: 'III', arm: 'free', model: 'mock', mock: fixed, market: 'rising', valueGiven: false });
    console.log('free / value not given / rising');
    check(/It is given to you for every period\./.test(on.system) && !/It is given to you/.test(off.system) && /Its numbers are not given to you/.test(off.system), 'the sentence of the system prompt on the value is wrong');
    check(on.system.replace('It is given to you for every period.', 'X') === off.system.replace('Its numbers are not given to you; you can work them out from the description of the asset.', 'X'), 'the system prompts differ by more than that sentence');
    check(off.calls.every((x) => !/Fundamental value/.test(x.user)) && on.calls.every((x) => /Fundamental value in this period: \d+\./.test(x.user)), 'the value lines are shown without the option or missing with it');
    const strip = (u) => u.replace(/- Fundamental value of a share in each period of this round: [^\n]*\n- Fundamental value in this period: \d+\.\n/, '');
    check(on.calls.length === off.calls.length && on.calls.every((x, i) => strip(x.user) === off.calls[i].user), 'a request differs from its twin by more than the two value lines');
    check(off.rounds.every((r) => r.valueGiven === 0) && on.rounds.every((r) => r.valueGiven === 1) && off.meta.llm.valueGiven === false, 'the option is not recorded in the output');
    check(/dividend|holding cost/.test(off.calls[0].user) && /bought back|pays nothing more/.test(off.calls[0].user), 'the rules of the asset are missing from a request without the value');
  }
  // the spending cap: with prices and a cap, no request is sent that could take the batch past the cap,
  // refused requests are counted, and what is recorded as spent never exceeds the cap
  {
    const mk = () => ({ cap: 0.02, spent: 0, reserved: 0, refused: 0, priceIn: 0.30, priceCached: 0.30, priceOut: 1.20, n: 0, onSpend() { this.n++; } });
    const b = mk();
    const r1 = await runSessionLLM({ seed: 3, preAsset: 'linearDeclining', T: 4 }, { plan: 'III', arm: 'free', model: 'mock', mock: mockFree, market: 'flat' }, { budget: b });
    console.log('budget / cap');
    check(b.spent <= b.cap + 1e-12 && b.spent > 0.5 * b.cap, `spent ${b.spent.toFixed(5)} against a cap of ${b.cap}`);
    check(b.refused > 0 && r1.meta.usage.refusedByCap === b.refused, 'no request was refused although the cap is below the cost of the session');
    check(Math.abs(b.reserved) < 1e-12, 'a reservation was not released');
    check(r1.calls.filter((x) => x.error && /spend cap reached/.test(x.error)).length === b.refused, 'a refused request is not recorded as such, or was retried');
    const big = mk(); big.cap = 100;
    const r2 = await runSessionLLM({ seed: 3, preAsset: 'linearDeclining', T: 4 }, { plan: 'III', arm: 'free', model: 'mock', mock: mockFree, market: 'flat' }, { budget: big });
    check(big.refused === 0 && r2.calls.every((x) => !x.error) && big.n === r2.calls.length, 'a request was refused or not counted under a cap that is not binding');
    const u = r2.meta.usage;
    check(Math.abs(big.spent - (u.promptTokens * 0.30 + u.completionTokens * 1.20) / 1e6) < 1e-9, 'the amount recorded as spent is not tokens times prices');
  }
  // the deepseek provider: the provider's own address, its model name, thinking switched off, and the
  // same message format; a request to the default provider is unchanged (no extra field)
  {
    const sent = [];
    await runSessionLLM({ seed: 3, preAsset: 'linearDeclining', T: 2 }, { plan: 'III', arm: 'free', model: 'deepseek-flash', provider: 'deepseek', mock: mockFree, market: 'flat', onRequest: (url, body) => sent.push({ url, body }) });
    const plain = [];
    await runSessionLLM({ seed: 3, preAsset: 'linearDeclining', T: 2 }, { plan: 'III', arm: 'free', model: 'gpt-5.4-nano', mock: mockFree, market: 'flat', onRequest: (url, body) => plain.push({ url, body }) });
    console.log('provider / deepseek');
    check(sent.length > 0 && sent.every((s) => s.url === 'https://api.deepseek.com/chat/completions'), 'a deepseek request goes to ' + (sent[0] && sent[0].url));
    check(sent.every((s) => s.body.model === 'deepseek-flash' && s.body.thinking && s.body.thinking.type === 'disabled' && s.body.max_tokens === 1024 && s.body.temperature === 0.4 && s.body.messages.length === 2), 'a deepseek request body is not as specified');
    check(plain.length > 0 && plain.every((s) => s.url === 'https://api.openai.com/v1/chat/completions' && Object.keys(s.body).join(',') === 'model,temperature,max_completion_tokens,messages'), 'a request to the default provider changed: ' + (plain[0] && Object.keys(plain[0].body).join(',')));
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
