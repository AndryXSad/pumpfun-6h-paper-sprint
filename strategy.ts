// Whale-filter paper-trading bot for agent-fun/replay/v2 (Pump.fun 6H Paper Sprint).
//
// Design (found by local backtesting on the kit's dev window; every parameter below was
// chosen by grid search, not copied from any other entry):
//
// - Watch every coin from its CreateEvent. Track the largest single buy (in SOL) any wallet
//   has made on it so far, and the cumulative buys in its first 600 slots.
// - Buy a coin only once a single wallet has bought at least WHALE_SOL of it in one
//   trade: a whale-sized buy is the only entry signal that stayed profitable in the dev
//   window. The cumulative-buy leg is disabled (threshold 999 SOL, never reached).
// - Entry also needs real SOL reserves >= ENTRY_R_SOL at decision time. Stake is BUY_SOL
//   per coin, capped at 1% of the real SOL reserve (the engine enforces the same cap).
// - Exit the whole position when its sell value reaches TP x its cost, when it falls to
//   SL x its cost, or after MAX_HOLD slots held. No trailing stop by default (trail 1.0
//   disables it), no partial exits, no re-entry: a sold coin is never bought again.
// - Value is the sell proceeds against current reserves after curve fees (95 + 30 bps),
//   minus one tx fee; cost is the SOL spent on the tokens still held (curve fees included).
// - At most 5 open positions, at most 16 orders per reply, one buy per mint ever.
//
// A pure function of the batches it is fed: no clock, no randomness, no I/O, no network.

import { BPS, type BotState, type Batch, type OrderInput, type Pubkey } from './vendor/agentfun-bot.ts';

const SOL = 1_000_000_000n;

export interface WhaleParams {
  /** A single buy of at least this many SOL marks a coin whale-backed. */
  whaleSol: number;
  /** Cumulative buys in the first `window` slots that would also qualify (999 = disabled). */
  cumvolSol: number;
  /** First `window` slots after creation count toward the cumulative-buy leg. */
  window: number;
  /** Minimum real SOL reserve at decision time. */
  entryRSol: number;
  /** Lamports to spend per coin. */
  buySol: number;
  /** Exit when value >= TP x cost. */
  tp: number;
  /** Exit when value <= SL x cost. */
  sl: number;
  /** Trailing stop fraction (1.0 = off): exit on a fall of this much from the peak value, once the peak is >= 1.1x cost. */
  trail: number;
  /** Exit after holding this many slots. */
  maxHold: number;
}

/** Shipped settings: the configuration that scored best in local backtesting. */
export const DEFAULT_PARAMS: WhaleParams = {
  whaleSol: 6,
  cumvolSol: 999,
  window: 600,
  entryRSol: 1,
  buySol: 50_000_000,
  tp: 1.6,
  sl: 0.99,
  trail: 1.0,
  maxHold: 3600,
};

/** Curve fees used to value a position: protocol 95 bps + creator 30 bps. */
const PROTO_BPS = 95n;
const CREATOR_BPS = 30n;
/** Smallest buy worth paying the tx fee for (0.01 SOL). */
const MIN_BUY = 10_000_000n;

interface Coin {
  mint: Pubkey;
  createSlot: number;
  /** Largest single buy (quote lamports) seen on this coin. */
  maxBuy: bigint;
  /** Buys within `window` slots of creation (quote lamports). */
  cumBuy: bigint;
  /** Bought once, exited, or completed: never buy again. */
  decided: boolean;
  complete: boolean;
}

interface Held {
  /** Decision slot of the buy order that opened the position. */
  openedSlot: number;
  /** Best value/cost multiple seen (as value*100/cost, for the trailing stop). */
  peak: bigint;
}

export interface Strategy {
  onBatch(state: BotState, batch: Batch): OrderInput[];
}

/** Ceiling division for non-negative bigints. */
function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

/**
 * What selling `tokens` against (vq, vt) pays after curve fees, capped by the real SOL
 * the curve holds. Mirrors the bonding-curve sell math: q = t*vq/(vt+t), fees ceil'd per leg.
 */
function sellValue(tokens: bigint, vq: bigint, vt: bigint, rq: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  let q = (tokens * vq) / (vt + tokens);
  if (q > rq) q = rq;
  const fee = ceilDiv(q * PROTO_BPS, BPS) + ceilDiv(q * CREATOR_BPS, BPS);
  return q - fee;
}

export function createStrategy(P: WhaleParams = DEFAULT_PARAMS): Strategy {
  const whaleSol = BigInt(Math.round(P.whaleSol * 1_000_000_000));
  const cumvolSol = BigInt(Math.round(P.cumvolSol * 1_000_000_000));
  const entryRSol = BigInt(Math.round(P.entryRSol * 1_000_000_000));
  const buySol = BigInt(P.buySol);
  const tpNum = BigInt(Math.round(P.tp * 100));
  const slNum = BigInt(Math.round(P.sl * 100));
  const trailOff = P.trail >= 1.0;
  const trailNum = BigInt(Math.round(P.trail * 100)); // trail as percent, e.g. 2 for 0.02

  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  /**
   * Mints in the order their buys filled. The replay's seeded tx-failure draw is
   * keyed on (batch seq, order index), so the reply's order decides which orders
   * fail: exits must run in position-open order (fill order), not in the
   * mint-sorted order the account report arrives in.
   */
  const openOrder: Pubkey[] = [];

  function hasPendingBuy(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) {
      if (p.order.mint === mint && p.order.side === 'buy') return true;
    }
    return false;
  }

  function hasPendingSell(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) {
      if (p.order.mint === mint && p.order.side === 'sell') return true;
    }
    return false;
  }

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          maxBuy: 0n,
          cumBuy: 0n,
          decided: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined || !e.is_buy) continue;
        const q = BigInt(e.quote_amount);
        if (q > c.maxBuy) c.maxBuy = q;
        if (e.slot - c.createSlot <= P.window) c.cumBuy += q;
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.decided = true;
        }
      }
    }
  }

  return {
    onBatch(state, batch) {
      readEvents(batch);
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint; rq: bigint }>();
      for (const m of batch.marks) {
        marks.set(m.mint, {
          vq: BigInt(m.virtual_quote_reserves),
          vt: BigInt(m.virtual_token_reserves),
          rq: BigInt(m.real_quote_reserves),
        });
      }

      // Drop tracking for positions the harness closed itself, and record the
      // order positions opened in (buy-fill order, for exit ordering).
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          const i = openOrder.indexOf(f.mint);
          if (i >= 0) openOrder.splice(i, 1);
        } else if (f.side === 'buy' && f.status === 'filled' && !openOrder.includes(f.mint)) {
          openOrder.push(f.mint);
        } else if (f.side === 'sell' && f.status === 'filled' && !state.positions.has(f.mint)) {
          const i = openOrder.indexOf(f.mint);
          if (i >= 0) openOrder.splice(i, 1);
        }
      }
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !hasPendingBuy(state, mint)) {
          held.delete(mint);
          const i = openOrder.indexOf(mint);
          if (i >= 0) openOrder.splice(i, 1);
        }
      }

      // Exits first, in position-open order.
      for (const mint of [...openOrder]) {
        const pos = state.positions.get(mint);
        if (pos === undefined) continue;
        if (orders.length >= cap) break;
        if (hasPendingSell(state, mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, peak: 0n };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves, rq: cv.real_quote_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt, mk.rq) - tx;
        const basis = pos.cost_lamports;
        if (value <= 0n || basis <= 0n) continue;
        // Multiple as value*100/cost, in percent (160 = 1.60x).
        const mult = (value * 100n) / basis;
        if (mult > h.peak) h.peak = mult;
        let exit = false;
        if (value * 100n >= basis * tpNum) exit = true;
        else if (value * 100n <= basis * slNum) exit = true;
        else if (!trailOff && h.peak >= 110n && mult <= (h.peak * (100n - trailNum)) / 100n) exit = true;
        else if (state.slot - h.openedSlot > P.maxHold) exit = true;
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        held.delete(mint);
        // Keep the mint in openOrder until the sell fill lands: if the sell
        // fails, the position is still held and must be exited again.
        if (c !== undefined) c.decided = true;
      }

      // Entries: only coins that had an event in this batch.
      let free = state.freeCashLamports();
      let open = state.committedPositionCount();
      for (const e of batch.events) {
        if (open >= state.hello.caps.max_open_positions || orders.length >= cap) break;
        const mint = e.mint;
        const c = coins.get(mint);
        if (c === undefined || c.decided || c.complete) continue;
        if (state.positions.has(mint) || hasPendingBuy(state, mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) {
          c.decided = true;
          continue;
        }
        if (curve.real_quote_reserves < entryRSol) continue;
        if (c.maxBuy < whaleSol && c.cumBuy < cumvolSol) continue;
        const maxBuy = state.maxBuyLamports(mint);
        const amount = buySol < maxBuy ? buySol : maxBuy;
        if (amount < MIN_BUY) continue;
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: 10_000 });
        c.decided = true;
        held.set(mint, { openedSlot: state.slot, peak: 100n });
        free -= amount + tx;
        open += 1;
      }
      return orders;
    },
  };
}
