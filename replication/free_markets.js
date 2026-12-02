'use strict';
/* =====================================================================
   free_markets.js — three markets whose fundamental value is the value
   of what a share pays inside a round.

   Of the platform's six assets only Linear Declining has that property
   (a round pays its final cash, and the reference value of the other
   five is not the expected payoff of a share). For a trader who is told
   the payoff rule, a test of whether prices follow the value needs
   assets for which the two coincide. These three do, with no
   discounting and no interest:

     falling   dividend 10 or 0 with equal probability (mean 5),
               nothing after the last period:  FV_t = 5 (T - t + 1)
               This is the platform's Linear Declining asset, unchanged.
     flat      dividend +5 or -5 with equal probability (mean 0),
               every share bought back at 50 after the last period:
               FV_t = 50
     rising    a holding cost of 10 or 0 with equal probability
               (mean -5), every share bought back at 5 (T + 1) after the
               last period:  FV_t = 5 t         (the mirror of falling)

   A negative dividend is taken from the holder's cash by the engine's
   own payDividend (market.js:274-284), which adds d x shares to cash.
   The buy-back is not in the engine: the engine's round payoff is final
   cash. The runner adds buy-back x shares to the cash at the end of the
   round when it reports a trader's earnings, and the prompt states the
   rule.

   The objects follow the asset contract of platform/js/assets.js
   (init, fundamentalValue, modelBasedFV, heuristicParts, drawDividend)
   and are installed with the engine's own Market.setAsset. Nothing in
   the platform files is edited.
   ===================================================================== */

function makeMarket(kind, platformLD) {
  if (kind === 'falling') {
    // the platform's own object, so that this market is Linear Declining exactly as coded
    return { asset: platformLD, buyBack: () => 0, kind,
      dividendText: 'a dividend of 10 cents with probability one half and of 0 cents with probability one half, 5 cents on average',
      endText: (T) => `After period ${T} a share pays nothing more and has no value.` };
  }
  if (kind === 'flat') {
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
    return { asset, buyBack: () => 50, kind,
      dividendText: 'a dividend of 5 cents with probability one half and a charge of 5 cents with probability one half (a charge is taken from your cash), 0 cents on average',
      endText: (T) => `After period ${T} every share is bought back from its holder for 50 cents.` };
  }
  if (kind === 'rising') {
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
    return { asset, buyBack: (T) => 5 * (T + 1), kind,
      dividendText: 'a holding cost of 10 cents with probability one half and of 0 cents with probability one half (the cost is taken from your cash), 5 cents on average',
      endText: (T) => `After period ${T} every share is bought back from its holder for ${5 * (T + 1)} cents.` };
  }
  throw new Error('market must be falling, flat or rising');
}

const MARKETS = ['falling', 'flat', 'rising'];

module.exports = { makeMarket, MARKETS };
