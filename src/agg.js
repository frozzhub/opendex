// Candles and rolling windows. Pure and in memory; the caller persists closed minutes.

export const WINDOWS = { m5: 300, h1: 3600, h6: 21600, h24: 86400 };

/** SOL per whole token at the trade's own fill. Reserves are the fallback for a zero-size fill: on some pump curves the
 *  virtual reserves sit 10-25% off the real fill price (fixture, 47 of 112 trades), so they are never the first choice. */
export const priceSol = (t, decimals = 6) =>
  t.tokens > 0 && t.sol > 0 ? t.sol / 1e9 / (t.tokens / 10 ** decimals) : t.reserveSol / 1e9 / (t.reserveTokens / 10 ** decimals);
export const volSol = (t) => t.sol / 1e9;

export class Minutes {
  constructor() {
    this.m = new Map(); // mint -> Map(minute t -> bucket)
    this.closedUpTo = new Map(); // mint -> newest minute already closed (pruned after an hour)
    this.late = 0;
  }

  add(trade, decimals = 6) {
    const t = Math.floor(trade.t / 60) * 60;
    if (t <= (this.closedUpTo.get(trade.mint) ?? -Infinity)) { this.late++; return null; }
    const p = priceSol(trade, decimals);
    if (!Number.isFinite(p) || p <= 0) return null;
    let byT = this.m.get(trade.mint);
    if (!byT) this.m.set(trade.mint, (byT = new Map()));
    let b = byT.get(t);
    if (!b) byT.set(t, (b = { mint: trade.mint, t, o: p, h: p, l: p, c: p, v: 0, bv: 0, buys: 0, sells: 0 }));
    b.h = Math.max(b.h, p);
    b.l = Math.min(b.l, p);
    b.c = p;
    b.v += volSol(trade);
    if (trade.side === "buy") { b.buys++; b.bv += volSol(trade); } else b.sells++;
    return b;
  }

  /** Remove and return every bucket older than beforeT. */
  close(beforeT) {
    const out = [];
    for (const [mint, byT] of this.m) {
      for (const [t, b] of byT) {
        if (t >= beforeT) continue;
        out.push(b);
        byT.delete(t);
        if (t > (this.closedUpTo.get(mint) ?? -Infinity)) this.closedUpTo.set(mint, t);
      }
      if (!byT.size) this.m.delete(mint);
    }
    for (const [mint, t] of this.closedUpTo) if (t < beforeT - 3600) this.closedUpTo.delete(mint); // an hour-late trade is merged by the caller's upsert
    return out;
  }

  /** The newest open bucket for a mint, or null. */
  open(mint) {
    const byT = this.m.get(mint);
    if (!byT) return null;
    let best = null;
    for (const b of byT.values()) if (!best || b.t > best.t) best = b;
    return best;
  }

  size() {
    let n = 0;
    for (const byT of this.m.values()) n += byT.size;
    return n;
  }
}

/** candles = closed 1m rows for one mint, ascending; live = the open bucket or null. */
export function windows(candles, now, live = null) {
  const all = live ? [...candles, live] : candles;
  const price = all.length ? all[all.length - 1].c : null;
  const out = { priceSol: price, change: {}, volSol: {}, buyVolSol: {}, sellVolSol: {}, txns: {} };
  for (const [k, w] of Object.entries(WINDOWS)) {
    const from = now - w;
    let v = 0, bv = 0, vk = 0, buys = 0, sells = 0, ref = null;
    for (const c of all) {
      if (c.t >= from) { v += c.v; buys += c.buys; sells += c.sells; if (c.bv != null) { bv += c.bv; vk += c.v; } } else ref = c.c;
    }
    if (ref === null && all.length) ref = all[0].o; // coin younger than the window
    out.change[k] = price === null || !(ref > 0) ? null : (price / ref - 1) * 100;
    out.volSol[k] = v;
    out.buyVolSol[k] = bv; // rows stored before the bv column existed (bv null) are left out of both sides of the split
    out.sellVolSol[k] = vk - bv;
    out.txns[k] = { buys, sells };
  }
  return out;
}

/** Aggregate ascending 1m candles to res seconds (300, 900, 3600). */
export function rollup(candles1m, res) {
  const out = [];
  for (const c of candles1m) {
    const t = Math.floor(c.t / res) * res;
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, c.h);
      last.l = Math.min(last.l, c.l);
      last.c = c.c;
      last.v += c.v;
      last.buys += c.buys;
      last.sells += c.sells;
    } else out.push({ t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, buys: c.buys, sells: c.sells });
  }
  return out;
}

/** The integer stats src/rules.js reads. */
export const statsForRules = (win, liqSol) => ({
  vol1h: Math.round(win.volSol.h1 * 1e9),
  buys1h: win.txns.h1.buys,
  sells1h: win.txns.h1.sells,
  liq: liqSol,
});

/** Closes (SOL, as stored) at t-23h ... t-1h, carried forward through quiet hours; leading hours before the first candle are skipped.
 *  The caller appends the live price as the 24th point. candles ascending. */
export function hourlyCloses(candles, t) {
  const out = [];
  let i = 0, last = null;
  for (let k = 23; k >= 1; k--) {
    const x = t - k * 3600;
    while (i < candles.length && candles[i].t < x) last = candles[i++].c;
    if (last !== null) out.push(last);
  }
  return out;
}
