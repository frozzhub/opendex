import { test } from "node:test";
import assert from "node:assert/strict";
import { priceSol, volSol, Minutes, windows, rollup, statsForRules } from "../src/agg.js";
import { listed } from "../src/rules.js";

// price = (rs/1e9)/(rt/1e6); rs=1e9 lamports, rt = 1e6/price raw tokens
const tr = (t, price, sol = 1e9, side = "buy", mint = "M") => ({ t, mint, side, sol, reserveSol: 1e9, reserveTokens: 1e6 / price });

test("price and volume", () => {
  assert.equal(priceSol(tr(0, 2)), 2);
  assert.equal(volSol({ sol: 2.5e9 }), 2.5);
});

test("candles: boundaries, h/l, last by arrival, counts", () => {
  const m = new Minutes();
  m.add(tr(59, 1));
  m.add(tr(60, 2));
  m.add(tr(119, 5, 1e9, "sell"));
  m.add(tr(65, 3)); // arrives late within the open minute: c is last by arrival
  assert.equal(m.size(), 2);
  const closed = m.close(60);
  assert.equal(closed.length, 1);
  assert.deepEqual(closed[0], { mint: "M", t: 0, o: 1, h: 1, l: 1, c: 1, v: 1, bv: 1, buys: 1, sells: 0 });
  const b = m.open("M");
  assert.equal(b.t, 60);
  assert.deepEqual([b.o, b.h, b.l, b.c, b.buys, b.sells, b.v], [2, 5, 2, 3, 2, 1, 3]);
  assert.equal(m.open("X"), null);
});

test("late trades for a closed minute are counted, not merged", () => {
  const m = new Minutes();
  m.add(tr(10, 1));
  m.close(60);
  assert.equal(m.add(tr(30, 9)), null);
  assert.equal(m.late, 1);
  assert.equal(m.size(), 0);
  assert.ok(m.add(tr(61, 1)));
  assert.equal(m.add(tr(5, 1, 1e9, "buy", "OTHER")) !== null, true); // other mint unaffected
});

const c = (t, o, cl, v = 1, buys = 1, sells = 0) => ({ t, o, h: Math.max(o, cl), l: Math.min(o, cl), c: cl, v, buys, sells });

test("windows: reference is the close before the window", () => {
  const now = 10_000;
  const candles = [c(now - 4000, 1, 1), c(now - 400, 1, 2), c(now - 120, 2, 4)];
  const w = windows(candles, now, null);
  assert.equal(w.priceSol, 4);
  assert.equal(w.change.m5, 100); // ref = close of the candle at now-400 (2), price 4
  assert.equal(w.change.h1, 300); // ref = close of now-4000 (1)
  assert.equal(w.volSol.m5, 1);
  assert.equal(w.volSol.h1, 2);
  assert.deepEqual(w.txns.m5, { buys: 1, sells: 0 });
});

test("windows: younger than the window uses the first open; live counts", () => {
  const now = 10_000;
  const candles = [c(now - 200, 1, 2)];
  const live = { t: now - 30, o: 2, h: 3, l: 2, c: 3, v: 2, buys: 0, sells: 1 };
  const w = windows(candles, now, live);
  assert.equal(w.priceSol, 3);
  assert.equal(w.change.h24, 200); // first open 1 -> 3
  assert.equal(w.volSol.m5, 3);
  assert.deepEqual(w.txns.m5, { buys: 1, sells: 1 });
  assert.equal(windows([], now, null).priceSol, null);
  assert.equal(windows([], now, null).change.m5, null);
  assert.equal(windows([c(1, 1, 1)], 100_000, null).volSol.m5, 0);
});

test("rollup to 5m and 1h", () => {
  const rows = [c(300, 1, 2, 1, 1, 0), c(360, 2, 5, 2, 0, 1), c(600, 5, 3, 3, 2, 2)];
  const r = rollup(rows, 300);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0], { t: 300, o: 1, h: 5, l: 1, c: 5, v: 3, buys: 1, sells: 1 });
  assert.equal(r[1].t, 600);
  const h = rollup(rows, 3600);
  assert.deepEqual([h.length, h[0].t, h[0].o, h[0].c, h[0].v], [1, 0, 1, 3, 6]);
});

test("statsForRules gives integers rules.js accepts", () => {
  const now = 10_000;
  const candles = Array.from({ length: 25 }, (_, i) => c(now - 3000 + i * 60, 1, 1, 0.5, 1, 0));
  const s = statsForRules(windows(candles, now, null), 2e9);
  assert.deepEqual(s, { vol1h: 12_500_000_000, buys1h: 25, sells1h: 0, liq: 2e9 });
  assert.equal(listed(s), true);
});

test("priceSol prefers the fill price over off-curve reserves", () => {
  // 0.5 SOL for 1,000,000 whole tokens (6 decimals) = 5e-7 SOL each, while reserves say 1e-9.
  assert.equal(priceSol({ sol: 5e8, tokens: 1e12, reserveSol: 1e9, reserveTokens: 1e15 }), 5e-7);
  assert.equal(priceSol({ sol: 0, tokens: 0, reserveSol: 1e9, reserveTokens: 1e15 }), 1e-9);
});
