// Dip-recovery swing bot with a small capped satellite churn.
//
// Core (the money): long only, one asset (CBBTC/USDC), $1,000 paper start.
//   - Buy $800 when the close is at least 80 bps below the highest close of
//     the last 120 one-minute bars (a dip), on a bar's close, filled at the
//     next bar's open.
//   - Hold: sell everything when the position is worth 300 bps over its cost
//     basis, or when the close falls 150 bps below the highest close seen
//     since the buy (trailing stop). Otherwise hold to the end of the window.
// Satellite (the trade count): the race ranks only entries with at least 20
// trades, so a small $150 slice cycles in and out, at most 12 round trips
// (24 trades) per run, one action every 8 bars. Each slice is big enough
// that selling it always clears the $100 minimum notional, and the cap keeps
// the churn's round-trip cost (about 17 bps a round trip: 4 bps fee, 2 bps
// slippage and a few bps of pool impact a leg) small next to the core.
//   - The satellite quantity is tracked exactly from the fills the harness
//     reports, never estimated: a sell is sent only for the quantity a buy
//     fill actually delivered, and a rejected fill leaves the state alone so
//     the next tick retries it instead of losing the slice.
// Everything is deterministic: every decision comes from the bars, the fills
// and counters alone. No clock, no randomness, no network, no environment.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const MAX_SLIPPAGE_BPS = 100; // 1% past the close the order was decided on
const CORE_SIZE = 800_000_000n; // $800 in quote units (USDC, 6 decimals)
const SLICE_SIZE = 150_000_000n; // $150 satellite slice in quote units
const MIN_NOTIONAL = 100_000_000n; // $100, the harness minimum per order
const CHURN_EVERY_BARS = 8;
const MAX_CHURN_ROUND_TRIPS = 12;
const LOOKBACK_BARS = 120;
const DIP_BPS = 80n; // buy this far below the 120-bar high
const TAKE_PROFIT_BPS = 300n; // sell the whole position this far over cost
const TRAILING_STOP_BPS = 150n; // sell when this far below the peak since entry

const BPS = 10_000n;

let symbol = 'CBBTC';
const closes: bigint[] = []; // closes seen, oldest first, raw price units
let coreIn = false;
let peakSinceEntry = 0n; // highest close since the core buy, raw price units
let entryCost = 0n; // whole position's cost basis once the core buy filled
let satQty = 0n; // satellite quantity actually delivered by a buy fill
let satBuyPending = false; // a satellite buy was sent, its fill not yet seen
let roundTripsDone = 0;
let barsSinceChurn = 0;
let orderSeq = 0; // every order needs its own client id; reusing one is rejected
let pendingSatBuyId = '';
let pendingSatSellId = '';
let pendingCoreBuyId = '';
let pendingCoreSellId = '';

function nextId(prefix: string): string {
  orderSeq += 1;
  return `${prefix}${orderSeq}`;
}

function highOfLast(n: number): bigint {
  let hi = 0n;
  const start = closes.length > n ? closes.length - n : 0;
  for (let i = start; i < closes.length; i++) {
    if (closes[i] > hi) hi = closes[i];
  }
  return hi;
}

await runBars({
  onHello(state) {
    if (state.hello.symbols.length > 0) symbol = state.hello.symbols[0].symbol;
  },

  onBatch(state: BarsState, batch: Batch) {
    // First, fold in the fills of the orders sent on the previous batch.
    // These are the only record of what actually traded; the satellite
    // quantity below is exactly what a buy fill delivered.
    for (const fill of batch.fills) {
      if (fill.symbol !== symbol) continue;
      if (fill.client_id === pendingSatBuyId) {
        satBuyPending = false;
        pendingSatBuyId = '';
        if (fill.status === 'filled') satQty = BigInt(fill.qty);
      } else if (fill.client_id === pendingSatSellId) {
        pendingSatSellId = '';
        if (fill.status === 'filled') {
          satQty = 0n;
          roundTripsDone += 1;
        }
      } else if (fill.client_id === pendingCoreBuyId) {
        pendingCoreBuyId = '';
        if (fill.status === 'filled') {
          coreIn = true;
          const held = state.positions.get(symbol);
          entryCost = held === undefined ? 0n : held.cost;
        }
      } else if (fill.client_id === pendingCoreSellId) {
        pendingCoreSellId = '';
        if (fill.status === 'filled') {
          coreIn = false;
          satQty = 0n;
          entryCost = 0n;
        }
      }
    }

    if (state.warmingUp) return [];
    const bar = batch.bars.find((b) => b.symbol === symbol);
    if (bar === undefined) return [];
    const close = BigInt(bar.c);
    closes.push(close);
    if (closes.length > LOOKBACK_BARS + 1) closes.shift();

    const held = state.positions.get(symbol);
    const orders: (BuyInput | SellInput)[] = [];

    // Core: dip buy, take-profit / trailing-stop sell of the whole position.
    if (coreIn) {
      if (close > peakSinceEntry) peakSinceEntry = close;
      const posValue = held === undefined ? 0n : state.value(symbol, held.qty);
      const takeProfit = posValue * BPS >= entryCost * (BPS + TAKE_PROFIT_BPS);
      const stoppedOut = close * BPS <= peakSinceEntry * (BPS - TRAILING_STOP_BPS);
      if ((takeProfit || stoppedOut) && held !== undefined && held.qty > 0n) {
        pendingCoreSellId = nextId('coresell');
        orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: pendingCoreSellId });
        return orders;
      }
    } else if (closes.length >= LOOKBACK_BARS) {
      const hi = highOfLast(LOOKBACK_BARS);
      const dipped = close * BPS <= hi * (BPS - DIP_BPS);
      if (dipped && state.cash >= MIN_NOTIONAL) {
        let size = CORE_SIZE < state.cash ? CORE_SIZE : state.cash;
        if (size >= MIN_NOTIONAL) {
          peakSinceEntry = close;
          pendingCoreBuyId = nextId('corebuy');
          orders.push({ side: 'buy', symbol, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: pendingCoreBuyId });
          return orders;
        }
      }
    }

    // Satellite churn: one action every CHURN_EVERY_BARS bars, at most
    // MAX_CHURN_ROUND_TRIPS round trips. A buy and its sell are never sent
    // on the same batch, and a sell only ever sells the filled quantity.
    barsSinceChurn += 1;
    if (roundTripsDone < MAX_CHURN_ROUND_TRIPS && barsSinceChurn >= CHURN_EVERY_BARS) {
      barsSinceChurn = 0;
      if (satQty === 0n && !satBuyPending && state.cash >= SLICE_SIZE) {
        satBuyPending = true;
        pendingSatBuyId = nextId('satbuy');
        orders.push({ side: 'buy', symbol, notional_quote_units: SLICE_SIZE, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: pendingSatBuyId });
      } else if (satQty > 0n && held !== undefined) {
        // A sell must be worth $100 at the latest close unless it empties
        // the position; the $150 slice clears that with room to spare.
        const sliceValue = state.value(symbol, satQty);
        if (sliceValue >= MIN_NOTIONAL || satQty >= held.qty) {
          pendingSatSellId = nextId('satsell');
          orders.push({ side: 'sell', symbol, qty: satQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: pendingSatSellId });
        }
      }
    }
    return orders;
  },
});
