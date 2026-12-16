// WashoutDip: buy a confirmed bounce after a washout, in small tranches, with brakes.
//
// A pump.fun curve that ran up, washed out 22-55% from its recent high, and is
// now being bought again (price already off the washout low, recent flow net
// positive from several distinct buyers) tends to retrace part of the drop.
// Chasing fresh momentum pays the top of that move; buying the first knife
// pays for the rest of the fall. This bot waits for both the washout and the
// first evidence of buyers returning, then risks a small stake.
//
// Sizing and brakes (the part that decides whether a good dev window survives
// a different final window):
//   - base stake 0.06 SOL (0.10 on deep curves), at most 3 tranches, adds only
//     into a position that is already working (+2%..+12%), never averaging down;
//   - per-order size always inside the harness cap of 1% of real reserve;
//   - equity brake: a 0.35 SOL drawdown from the equity peak pauses new
//     entries for 1500 slots; below 9.55 SOL equity, new entries stop except
//     for half-size pace probes (below);
//   - loss-streak brake: five losing exits in a row pause entries 800 slots;
//   - pace probes: the final window is 6h and needs >=20 round trips, so if
//     completed+open trips fall behind a 28-trip/6h pace, thresholds loosen
//     and stakes halve rather than missing the guardrail entirely.
//
// Exits: +22% take profit, trailing stop once up 12% (give back at most
// 10 points), -10% stop, flow-fade exit, 500-slot stale exit.
//
// Pure function of the batch stream: no clock, no randomness, no I/O, so the
// two graded executions produce byte-identical action logs.

import type { Batch, BotState, Mark, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export const P = {
  highWindow: 3000, // slots (~20 min) for the high the washout is measured from
  ddMin: 0.22,
  ddMax: 0.55,
  minRealSol: 5,
  maxRealSol: 80,
  minHighRealSol: 8,
  reboundMin: 0.04, // price already this far off the washout low
  reboundMax: 0.28,
  flowTrades: 10,
  minBuys: 6,
  minNetSol: 0.3,
  minBuyers: 4,
  maxSellShare: 0.4,
  baseStake: 60_000_000n, // 0.06 SOL
  strongStake: 100_000_000n, // 0.10 SOL when real reserve >= strongRealSol
  strongRealSol: 20,
  maxTranches: 3,
  addGainMin: 0.02,
  addGainMax: 0.12,
  addSpacing: 30,
  minBuy: 12_000_000n,
  takeProfit: 0.22,
  trailArm: 0.12,
  trailGiveBack: 0.1,
  stopLoss: 0.1,
  maxHold: 500,
  fadeNetSol: -1.5,
  cooldown: 600,
  maxEntriesPerBatch: 2,
  maxEntriesPerMint: 2,
  buySlipBps: 800,
  sellSlipBps: 10000,
  // brakes
  ddBrakeSol: 0.35,
  ddBrakePause: 1500,
  equityFloorSol: 9.55,
  lossStreak: 5,
  lossStreakPause: 800,
  // pace: trips wanted over a 6h (~54000 slot) final window
  paceTrips: 28,
  paceWindowSlots: 54000,
};

interface Tick { slot: number; price: number; realSol: number; isBuy: boolean; sol: number; user: string }
interface Book {
  ticks: Tick[];
  entrySlot: number;
  committed: bigint;
  stake: bigint;
  tranches: number;
  lastAddSlot: number;
  peakGain: number;
  coolUntil: number;
  exiting: boolean;
  entries: number;
}

const FEE_BPS = 125n;
const BPS = 10000n;

function liqValue(mark: Mark | undefined, tokens: bigint): bigint {
  if (!mark) return 0n;
  const vq = BigInt(mark.virtual_quote_reserves);
  const vt = BigInt(mark.virtual_token_reserves);
  const rq = BigInt(mark.real_quote_reserves);
  if (vt + tokens === 0n) return 0n;
  let q = (tokens * vq) / (vt + tokens);
  if (q > rq) q = rq;
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy() {
  const books = new Map<Pubkey, Book>();
  const book = (mint: Pubkey): Book => {
    let b = books.get(mint);
    if (!b) {
      b = { ticks: [], entrySlot: -1, committed: 0n, stake: 0n, tranches: 0, lastAddSlot: -1e9, peakGain: 0, coolUntil: -1, exiting: false, entries: 0 };
      books.set(mint, b);
    }
    return b;
  };
  let startSlot = -1;
  let peakEquity = 10;
  let pauseUntil = -1;
  let tripsDone = 0;
  const exitGains: number[] = [];

  return function onBatch(state: BotState, batch: Batch): OrderInput[] {
    const slot = batch.slot;
    if (startSlot < 0) startSlot = slot;
    const touched: Pubkey[] = [];
    const touchedSet = new Set<Pubkey>();
    for (const e of batch.events) {
      if (e.event !== 'TradeEvent') continue;
      const b = book(e.mint);
      const vt = Number(BigInt(e.virtual_token_reserves));
      const price = vt === 0 ? 0 : Number(BigInt(e.virtual_quote_reserves)) / vt;
      b.ticks.push({ slot, price, realSol: Number(BigInt(e.real_quote_reserves)) / 1e9, isBuy: e.is_buy, sol: Number(BigInt(e.sol_amount)) / 1e9, user: e.user });
      if (b.ticks.length > 600) b.ticks.splice(0, b.ticks.length - 600);
      if (!touchedSet.has(e.mint)) { touchedSet.add(e.mint); touched.push(e.mint); }
    }
    for (const f of batch.fills) {
      const b = books.get(f.mint);
      if (!b) continue;
      if (f.side === 'sell') {
        b.exiting = false;
        if (!state.positions.has(f.mint) && b.entrySlot >= 0) {
          b.committed = 0n; b.tranches = 0; b.entrySlot = -1; b.peakGain = 0;
          b.coolUntil = slot + P.cooldown;
          tripsDone++;
        }
      } else if (f.status !== 'filled' && !state.positions.has(f.mint)) {
        let pending = false;
        for (const o of state.pending.values()) if (o.order.mint === f.mint) pending = true;
        if (!pending && b.entrySlot >= 0) { b.committed = 0n; b.tranches = 0; b.entrySlot = -1; }
      }
    }

    const marks = new Map<Pubkey, Mark>();
    for (const m of batch.marks) marks.set(m.mint, m);
    const pendingMints = new Set<Pubkey>();
    for (const o of state.pending.values()) pendingMints.add(o.order.mint);

    // equity estimate + drawdown brake
    let equity = Number(state.cash) / 1e9;
    for (const [mint, h] of state.positions) {
      const v = liqValue(marks.get(mint), h.token_amount);
      equity += Number(v > 0n ? v : h.cost_lamports) / 1e9;
    }
    if (equity > peakEquity) peakEquity = equity;
    if (peakEquity - equity > P.ddBrakeSol && slot >= pauseUntil) pauseUntil = slot + P.ddBrakePause;

    const orders: OrderInput[] = [];
    const cap = state.hello.caps.max_orders_per_batch;
    const tx = state.txFeeLamports();

    // 1. exits and adds
    for (const mint of [...state.positions.keys()].sort()) {
      if (orders.length >= cap) break;
      const h = state.positions.get(mint)!;
      const b = book(mint);
      const curve = state.curves.get(mint);
      if (!curve || curve.complete || b.exiting) continue;
      const value = liqValue(marks.get(mint), h.token_amount);
      const gain = h.cost_lamports > 0n && value > 0n ? Number(value - h.cost_lamports) / Number(h.cost_lamports) : 0;
      if (gain > b.peakGain) b.peakGain = gain;
      const held = slot - (b.entrySlot < 0 ? slot : b.entrySlot);
      // flow fade on the newest trades
      let fadeNet = 0;
      const ft = b.ticks.slice(-8);
      for (const t of ft) fadeNet += t.isBuy ? t.sol : -t.sol;
      const exit =
        gain >= P.takeProfit ||
        (b.peakGain >= P.trailArm && gain <= b.peakGain - P.trailGiveBack) ||
        gain <= -P.stopLoss ||
        held >= P.maxHold ||
        (ft.length >= 8 && fadeNet < P.fadeNetSol && gain < 0.05);
      if (exit) {
        if (pendingMints.has(mint)) continue;
        orders.push({ side: 'sell', mint, token_amount: h.token_amount, max_slippage_bps: P.sellSlipBps });
        b.exiting = true;
        exitGains.push(gain);
        if (exitGains.length > 12) exitGains.shift();
        const lastN = exitGains.slice(-P.lossStreak);
        if (lastN.length === P.lossStreak && lastN.every((g) => g < 0)) pauseUntil = Math.max(pauseUntil, slot + P.lossStreakPause);
        continue;
      }
      // add only into a working position
      if (pendingMints.has(mint) || b.tranches >= P.maxTranches) continue;
      if (gain < P.addGainMin || gain > P.addGainMax) continue;
      if (slot - b.lastAddSlot < P.addSpacing) continue;
      let amount = b.stake;
      const sizeCap = (state.maxBuyLamports(mint) * 97n) / 100n;
      if (amount > sizeCap) amount = sizeCap;
      if (amount < P.minBuy) continue;
      if (state.freeCashLamports() - amount - tx < 0n) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: P.buySlipBps });
      b.committed += amount; b.tranches++; b.lastAddSlot = slot;
      pendingMints.add(mint);
    }

    // 2. new entries
    const elapsed = slot - startSlot;
    const paceWant = (P.paceTrips * Math.min(elapsed, P.paceWindowSlots)) / P.paceWindowSlots;
    const behindPace = elapsed > 6000 && tripsDone + state.committedPositionCount() < paceWant;
    const braked = slot < pauseUntil || equity < P.equityFloorSol;
    if (braked && !behindPace) return orders;
    if (state.committedPositionCount() >= state.hello.caps.max_open_positions) return orders;

    const ddMin = behindPace ? 0.15 : P.ddMin;
    const ddMax = behindPace ? 0.65 : P.ddMax;
    const minReal = behindPace ? 3 : P.minRealSol;

    interface Cand { mint: Pubkey; score: number; stake: bigint }
    const cands: Cand[] = [];
    for (const mint of touched) {
      if (state.positions.has(mint) || pendingMints.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const b = book(mint);
      if (slot < b.coolUntil || b.entries >= P.maxEntriesPerMint) continue;
      const ticks = b.ticks;
      if (ticks.length < 20) continue;
      const last = ticks[ticks.length - 1]!;
      if (last.realSol < minReal || last.realSol > P.maxRealSol) continue;
      if (!last.isBuy) continue;
      let hi = 0, hiReal = 0, lo = Infinity;
      for (let i = ticks.length - 1; i >= 0; i--) {
        const t = ticks[i]!;
        if (slot - t.slot > P.highWindow) break;
        if (t.price > hi) { hi = t.price; hiReal = t.realSol; }
        if (slot - t.slot <= 600 && t.price < lo) lo = t.price;
      }
      if (hi <= 0 || hiReal < P.minHighRealSol || !isFinite(lo) || lo <= 0) continue;
      const dd = 1 - last.price / hi;
      if (dd < ddMin || dd > ddMax) continue;
      const rebound = last.price / lo - 1;
      if (rebound < P.reboundMin || rebound > P.reboundMax) continue;
      // recent flow: buyers returning, broadly
      const flow = ticks.slice(-P.flowTrades);
      let buys = 0, net = 0, buySol = 0, sellSol = 0;
      const buyers = new Set<string>();
      for (const t of flow) {
        if (t.isBuy) { buys++; net += t.sol; buySol += t.sol; buyers.add(t.user); }
        else { net -= t.sol; sellSol += t.sol; }
      }
      if (buys < P.minBuys || net < P.minNetSol || buyers.size < P.minBuyers) continue;
      if (buySol + sellSol > 0 && sellSol / (buySol + sellSol) > P.maxSellShare) continue;
      let stake = last.realSol >= P.strongRealSol ? P.strongStake : P.baseStake;
      if (behindPace || braked) stake = stake / 2n;
      const sizeCap = (state.maxBuyLamports(mint) * 97n) / 100n;
      if (stake > sizeCap) stake = sizeCap;
      if (stake < P.minBuy) continue;
      const score = dd * 2 + Math.min(net, 5) / 5 + buyers.size / 10 + Math.min(last.realSol, 40) / 40 - rebound;
      cands.push({ mint, score, stake });
    }
    cands.sort((a, b2) => b2.score - a.score || (a.mint < b2.mint ? -1 : 1));
    let entries = 0;
    let open = state.committedPositionCount();
    for (const c of cands) {
      if (orders.length >= cap || entries >= P.maxEntriesPerBatch) break;
      if (open >= state.hello.caps.max_open_positions) break;
      if (state.freeCashLamports() - c.stake - tx < 0n) continue;
      const b = book(c.mint);
      orders.push({ side: 'buy', mint: c.mint, quote_lamports: c.stake, max_slippage_bps: P.buySlipBps });
      b.entrySlot = slot; b.committed = c.stake; b.stake = c.stake; b.tranches = 1;
      b.lastAddSlot = slot; b.peakGain = 0; b.exiting = false; b.entries++;
      entries++; open++;
    }
    return orders;
  };
}
