// Per-coin wallet stats for makers / buyers / sellers / top traders / dev activity. Memory only, main-venue trades only.
// Counts are exact for a window when every wallet active in it still has an entry: nothing evicted or aged out inside it,
// and the indexer was up for all of it. Otherwise that window is null.
export const WALLET_RETAIN = 6 * 3600;
// Measured (Node 26, 200k synthetic entries, 44-char key + 9-number object): 261 bytes per entry, so 130k entries = 34 MB, plus ~4 MB of overshoot
// between the 2-minute prunes = ~38 MB. At ~8,500 trades/min the cap is reached inside the hour, so makersWindow shrinks under load.
export const WALLET_CAP = 80_000; // top traders only now (makers moved to Makers below), so ~21 MB
const WINDOWS = { m5: 300, h1: 3600, h6: 21600, h24: 86400 };

export class WalletStats {
  constructor(startedAt, cap = WALLET_CAP, retain = WALLET_RETAIN) {
    this.startedAt = startedAt;
    this.cap = cap;
    this.retain = retain;
    this.byMint = new Map(); // mint -> Map(wallet -> entry)
    this.size = 0;
    this.horizon = 0; // entries with last activity before this may have been dropped
  }

  add(mint, wallet, side, sol, tokens, t) {
    let m = this.byMint.get(mint);
    if (!m) this.byMint.set(mint, (m = new Map()));
    let e = m.get(wallet);
    if (!e) { m.set(wallet, (e = { first: t, lastBuy: 0, lastSell: 0, buys: 0, sells: 0, bSol: 0, sSol: 0, bTok: 0, sTok: 0 })); this.size++; }
    if (side === "buy") { e.buys++; e.bSol += sol; e.bTok += tokens; if (t > e.lastBuy) e.lastBuy = t; }
    else { e.sells++; e.sSol += sol; e.sTok += tokens; if (t > e.lastSell) e.lastSell = t; }
  }

  /** Seconds of history that are complete: the longest window that may be shown. */
  window(now) { return Math.max(0, Math.min(this.retain, now - Math.max(this.startedAt, this.horizon))); }
  /** Unix second the complete history starts at. */
  since(now) { return now - this.window(now); }

  /** { m5: { makers, buyers, sellers }, ... } with nulls for windows we can't answer exactly. */
  counts(mint, now) {
    const win = this.window(now);
    const out = {}, acc = [];
    for (const [k, w] of Object.entries(WINDOWS)) {
      out[k] = w <= win ? { makers: 0, buyers: 0, sellers: 0 } : { makers: null, buyers: null, sellers: null };
      if (w <= win) acc.push([now - w, out[k]]);
    }
    const m = this.byMint.get(mint);
    if (m && acc.length) {
      for (const e of m.values()) {
        for (const [from, o] of acc) {
          const b = e.lastBuy >= from, sl = e.lastSell >= from;
          if (b) o.buyers++;
          if (sl) o.sellers++;
          if (b || sl) o.makers++;
        }
      }
    }
    return out;
  }

  entries(mint) { return this.byMint.get(mint); }

  /** Age out old entries, then evict the oldest-active ones if over the cap. Call from a tick, not per trade. */
  prune(now) {
    const ttl = now - this.retain;
    for (const [mint, m] of this.byMint) {
      for (const [w, e] of m) if (Math.max(e.lastBuy, e.lastSell) < ttl) { m.delete(w); this.size--; }
      if (!m.size) this.byMint.delete(mint);
    }
    if (this.size <= this.cap) return;
    const target = Math.floor(this.cap * 0.9), hist = new Map();
    for (const m of this.byMint.values()) for (const e of m.values()) { const b = Math.floor(Math.max(e.lastBuy, e.lastSell) / 60); hist.set(b, (hist.get(b) || 0) + 1); }
    let drop = this.size - target, cut = 0;
    for (const b of [...hist.keys()].sort((a, c) => a - c)) { cut = (b + 1) * 60; drop -= hist.get(b); if (drop <= 0) break; }
    for (const [mint, m] of this.byMint) {
      for (const [w, e] of m) if (Math.max(e.lastBuy, e.lastSell) < cut) { m.delete(w); this.size--; }
      if (!m.size) this.byMint.delete(mint);
    }
    this.horizon = Math.max(this.horizon, cut);
  }
}

// Makers / buyers / sellers only, kept lean so the counts cover hours, not minutes. Per coin: Map(32-bit wallet hash ->
// packed (lastBuyMinute << 15 | lastSellMinute)), minutes counted from `base`. Measured (Node, 1.02M entries in 6,000 maps):
// 42.6 bytes per entry, so the 700k cap is ~30 MB. The live preview added ~49 new coin+wallet pairs a second just after a
// restart, so 700k covers several hours. shortcut: a hash collision inside one coin merges two wallets (~1 in 4,000 at
// 6,000 wallets on a coin); upgrade to 64-bit keys if counts on huge coins need to be exact.
export const MAKERS_CAP = 700_000;
const MIN_MAX = 32767; // 15 bits of minutes (~22 days); the structure resets past it

export function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h | 0;
}

export class Makers {
  constructor(startedAt, cap = MAKERS_CAP, retain = 86400) {
    this.startedAt = startedAt;
    this.base = Math.floor(startedAt / 60) - 2 * 1440; // minute 0 = never; two days of room before the start for late or test trades
    this.cap = cap;
    this.retain = retain;
    this.byMint = new Map();
    this.size = 0;
    this.horizon = 0;
  }
  min(t) { return Math.floor(t / 60) - this.base; }

  add(mint, wallet, side, t) {
    let mn = this.min(t);
    if (mn < 1) return; // older than this structure
    if (mn > MIN_MAX) { this.byMint.clear(); this.size = 0; this.base = Math.floor(t / 60) - 1; this.horizon = t; mn = 1; }
    let m = this.byMint.get(mint);
    if (!m) this.byMint.set(mint, (m = new Map()));
    const k = hash32(wallet), v = m.get(k);
    if (v === undefined) this.size++;
    let b = v === undefined ? 0 : v >> 15, s = v === undefined ? 0 : v & 0x7fff;
    if (side === "buy") b = Math.max(b, mn); else s = Math.max(s, mn);
    m.set(k, (b << 15) | s);
  }

  window(now) { return Math.max(0, Math.min(this.retain, now - Math.max(this.startedAt, this.horizon))); }
  since(now) { return now - this.window(now); }

  counts(mint, now) {
    const win = this.window(now), out = {}, acc = [];
    for (const [k, w] of Object.entries(WINDOWS)) {
      out[k] = w <= win ? { makers: 0, buyers: 0, sellers: 0 } : { makers: null, buyers: null, sellers: null };
      if (w <= win) acc.push([this.min(now - w) + (((now - w) % 60) ? 1 : 0), out[k]]); // whole minutes inside the window
    }
    const m = this.byMint.get(mint);
    if (m && acc.length) for (const v of m.values()) {
      const b = v >> 15, s = v & 0x7fff;
      for (const [from, o] of acc) { const ib = b >= from, is = s >= from; if (ib) o.buyers++; if (is) o.sellers++; if (ib || is) o.makers++; }
    }
    return out;
  }

  prune(now) {
    const ttl = this.min(now - this.retain);
    const last = (v) => Math.max(v >> 15, v & 0x7fff);
    for (const [mint, m] of this.byMint) {
      for (const [k, v] of m) if (last(v) < ttl) { m.delete(k); this.size--; }
      if (!m.size) this.byMint.delete(mint);
    }
    if (this.size <= this.cap) return;
    const hist = new Map();
    for (const m of this.byMint.values()) for (const v of m.values()) { const l = last(v); hist.set(l, (hist.get(l) || 0) + 1); }
    let drop = this.size - Math.floor(this.cap * 0.9), cut = 0;
    for (const l of [...hist.keys()].sort((a, c) => a - c)) { cut = l + 1; drop -= hist.get(l); if (drop <= 0) break; }
    for (const [mint, m] of this.byMint) {
      for (const [k, v] of m) if (last(v) < cut) { m.delete(k); this.size--; }
      if (!m.size) this.byMint.delete(mint);
    }
    this.horizon = Math.max(this.horizon, (cut + this.base) * 60);
  }
}
