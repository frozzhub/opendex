// API v1.1 backend: wallet stats, buy/sell volume, curve %, spark, filters, traders, holders, route validation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeIndexer, addr, mockFetch } from "./review-helpers.mjs";
import { WalletStats } from "../src/wallets.js";
import { hourlyCloses } from "../src/agg.js";
const { default: api, filters } = await import("../src/index.js"); // after the harness hook is registered

const NOW = () => Math.floor(Date.now() / 1000);
const CURVE_TOK = 793_100_000e6;
let n = 0;
const mk = () => addr(100 + n++); // a fresh valid address
const trade = (mint, o = {}) => ({ sig: "s" + n++, slot: 1, t: NOW() - 100, mint, side: "buy", sol: 1e9, tokens: 1e12, reserveSol: 30e9, reserveTokens: 1e15, liqSol: 30e9, user: addr(80), creator: null, source: "pump", pool: null, ...o });
const settle = (ix, t = NOW()) => { ix.closeMinutes(t); ix.recomputeSome(t, 100); };

test("wallet counts per window, and the null rule for windows we have not watched", async () => {
  const { ix } = await makeIndexer();
  const t = NOW(), M = mk(), A = mk(), B = mk(), C = mk();
  ix.wallets.startedAt = ix.makers.startedAt = t - 7200; // up 2 h: m5 and h1 are answerable, h6 and h24 are not
  ix.addTrade(trade(M, { user: A, side: "buy", t: t - 60 }));
  ix.addTrade(trade(M, { user: A, side: "sell", t: t - 30 }));
  ix.addTrade(trade(M, { user: B, side: "sell", t: t - 1000 })); // in h1, not m5
  ix.addTrade(trade(M, { user: C, side: "buy", t: t - 5000 })); // before h1
  const c = ix.wallets.counts(M, t);
  assert.deepEqual(c.m5, { makers: 1, buyers: 1, sellers: 1 });
  assert.deepEqual(c.h1, { makers: 2, buyers: 1, sellers: 2 });
  assert.deepEqual(c.h6, { makers: null, buyers: null, sellers: null });
  assert.equal(c.h24.makers, null);
  assert.deepEqual(ix.summary(M, t).makers, { m5: 1, h1: 2, h6: null, h24: null });
  assert.equal(ix.health().makersWindow, 7200);
  ix.wallets.startedAt = ix.makers.startedAt = t - 400; // just started: only m5
  assert.deepEqual(ix.summary(M, t).makers, { m5: 1, h1: null, h6: null, h24: null });
});

test("the global cap evicts the oldest wallets and shrinks the answerable window", () => {
  const ws = new WalletStats(0, 100, 6 * 3600);
  const now = 1_800_000_000;
  for (let i = 0; i < 300; i++) ws.add("M" + (i % 3), "w" + i, "buy", 1, 1, now - 3000 + i * 10); // 300 wallets over 50 min
  ws.prune(now);
  assert.ok(ws.size <= 100, "size " + ws.size);
  assert.ok(ws.horizon > now - 3000, "horizon moved");
  assert.ok(ws.window(now) < 3600, "an hour is no longer answerable: " + ws.window(now));
  const recent = ws.counts("M0", now);
  assert.equal(recent.h1.makers, null);
  assert.ok(recent.m5.makers > 0 && recent.m5.makers <= 30, "m5 still exact: " + recent.m5.makers);
  assert.equal(recent.m5.makers, ws.counts("M0", now).m5.makers);
  ws.prune(now + 7 * 3600); // everything is older than the retention
  assert.equal(ws.size, 0);
});

test("buy and sell volume split sums to volume; old rows without bv are left out of the split", async () => {
  const { ix, ctx } = await makeIndexer();
  const t = NOW(), M = mk();
  ix.addTrade(trade(M, { side: "buy", sol: 2e9, t: t - 180 }));
  ix.addTrade(trade(M, { side: "sell", sol: 1e9, t: t - 120 }));
  settle(ix, t);
  let s = ix.summary(M, t);
  assert.ok(Math.abs(s._buyVol.h1 - 200) < 1e-6 && Math.abs(s._sellVol.h1 - 100) < 1e-6, JSON.stringify([s._buyVol.h1, s._sellVol.h1]));
  assert.ok(Math.abs(s._buyVol.h1 + s._sellVol.h1 - s.vol.h1) < 1e-6);
  // an open (unclosed) minute counts too
  ix.addTrade(trade(M, { side: "buy", sol: 1e9, t }));
  s = ix.summary(M, t);
  assert.ok(Math.abs(s._buyVol.m5 + s._sellVol.m5 - s.vol.m5) < 1e-6);
  // a pre-migration row (bv NULL) adds to vol but to neither side
  ctx.storage.sql.exec("INSERT INTO candles (mint, t, o, h, l, c, v, buys, sells, bv) VALUES (?, ?, 1e-9, 1e-9, 1e-9, 1e-9, 5, 3, 2, NULL)", M, Math.floor((t - 600) / 60) * 60);
  ix.recompute.add(M); ix.recomputeSome(t, 10);
  const s2 = ix.summary(M, t);
  assert.ok(s2.vol.h1 > s.vol.h1 + 400);
  assert.ok(Math.abs(s2._buyVol.h1 - s._buyVol.h1) < 1e-6 && Math.abs(s2._sellVol.h1 - s._sellVol.h1) < 1e-6);
  assert.deepEqual(Object.keys(ix.coin(M).coin.stats.h1).sort(), ["buyVolUsd", "buyers", "buys", "makers", "sellVolUsd", "sellers", "sells"]);
});

test("curvePct from the latest pump trade's rTok, clamped; 100 when complete; null off the curve", async () => {
  const { ix, ctx } = await makeIndexer();
  const A = mk(), B = mk(), C = mk(), D = mk();
  ix.addTrade(trade(A, { rTok: CURVE_TOK / 2 }));
  assert.ok(Math.abs(ix.summary(A).curvePct - 50) < 1e-9);
  ix.addTrade(trade(A, { rTok: CURVE_TOK * 0.2 }));
  assert.ok(Math.abs(ix.summary(A).curvePct - 80) < 1e-9, "latest trade wins");
  ix.addTrade(trade(B, { rTok: CURVE_TOK * 1.5 }));
  assert.equal(ix.summary(B).curvePct, 0, "clamped low");
  ix.addTrade(trade(B, { rTok: -5 }));
  assert.equal(ix.summary(B).curvePct, 100, "clamped high");
  ix.addTrade(trade(C, {}));
  assert.equal(ix.summary(C).curvePct, null, "no rTok known");
  ix.addTrade(trade(D, { source: "pumpswap", pool: mk(), rTok: 1 }));
  assert.equal(ix.summary(D).curvePct, null, "a pool coin is not on a curve");
  ctx.storage.sql.exec("UPDATE coins SET complete = 1 WHERE mint = ?", C); ix.coins.delete(C);
  assert.equal(ix.summary(C).curvePct, 100);
});

test("spark: hourly closes, carried through quiet hours, last point is the live price in USD", async () => {
  assert.deepEqual(hourlyCloses([], 100_000), []);
  const t = 1_000_000;
  const cs = [{ t: t - 5 * 3600 - 60, c: 1 }, { t: t - 2 * 3600 - 60, c: 2 }];
  const out = hourlyCloses(cs, t);
  assert.equal(out.length, 5); // first candle is 5 h+1 min back: points for k = 5..1
  assert.deepEqual(out, [1, 1, 1, 2, 2]);
  const { ix, ctx } = await makeIndexer();
  const now = NOW(), M = mk();
  const hour = (k, c) => ctx.storage.sql.exec("INSERT INTO candles (mint, t, o, h, l, c, v, buys, sells, bv) VALUES (?, ?, ?, ?, ?, ?, 1, 1, 0, 1)", M, Math.floor((now - k * 3600) / 60) * 60, c, c, c, c);
  hour(10, 1e-9); hour(3, 3e-9);
  ix.addTrade(trade(M, { t: now - 60, sol: 1e9, tokens: 1e12 })); // price 1e-3 SOL per token... raw 1e-3
  settle(ix, now);
  const s = ix.summary(M, now);
  assert.ok(s.spark.length >= 10 && s.spark.length <= 24, "len " + s.spark.length);
  assert.equal(s.spark[s.spark.length - 1], s.priceUsd);
  assert.equal(s.spark[0], 1e-9 * 1e6 * 100);
  const fresh = mk();
  ix.addTrade(trade(fresh));
  assert.deepEqual(ix.summary(fresh).spark, []); // not recomputed yet: unknown
});

async function listWorld() {
  const w = await makeIndexer();
  const { ix, ctx } = w, t = NOW();
  const X = mk(), Y = mk(), Z = mk(), P = mk(); // X small and young, Y big and old with a profile, Z unknown age, P on an AMM
  ix.addTrade(trade(X, { liqSol: 10e9, sol: 1e9, rTok: CURVE_TOK * 0.5 }));
  ix.addTrade(trade(Y, { liqSol: 100e9, sol: 5e9, rTok: CURVE_TOK * 0.2 }));
  ix.addTrade(trade(Z, { liqSol: 50e9, sol: 3e9, rTok: CURVE_TOK * 0.9 }));
  ix.addTrade(trade(P, { liqSol: 20e9, sol: 4e9, source: "pumpswap", pool: mk() }));
  const sql = ctx.storage.sql;
  sql.exec("UPDATE coins SET created_at = ? WHERE mint = ?", t - 2 * 3600, X);
  sql.exec("UPDATE coins SET created_at = ? WHERE mint = ?", t - 50 * 3600, Y);
  sql.exec("UPDATE coins SET created_at = ? WHERE mint = ?", t - 5 * 3600, P);
  ix.coins.clear();
  ix.profileSet = new Set([Y]);
  settle(ix, t);
  return { ...w, X, Y, Z, P, t };
}
const mints = (r) => r.coins.map((c) => c.mint);

test("each /api/coins filter; filters apply after the cached tab order", async () => {
  const { ix, X, Y, Z, P } = await listWorld();
  const L = (filters, extra = {}) => mints(ix.list({ tab: "volume", window: "h24", filters, ...extra }));
  const all = L({});
  assert.deepEqual(all, [Y, P, Z, X]); // by 24h volume: 5, 4, 3, 1 SOL
  assert.deepEqual(L({ minLiq: 10000 }), [Y, Z]); 
  assert.deepEqual(L({ maxLiq: 3000 }), [X]);
  assert.deepEqual(L({ minMcap: 0, maxMcap: 1e12 }), all);
  assert.deepEqual(L({ minMcap: 1e12 }), []);
  assert.deepEqual(L({ minVol: 350 }), [Y, P]);
  assert.deepEqual(L({ minTxns: 2 }), []);
  assert.deepEqual(L({ minTxns: 1 }), all);
  assert.deepEqual(L({ minAge: 180 }), [Y, P]);
  assert.deepEqual(L({ maxAge: 600 }), [P, X], "Z has no createdAt and fails an age filter");
  assert.deepEqual(L({ minAge: 180, maxAge: 600 }), [P]);
  assert.deepEqual(L({ profile: true }), [Y]);
  assert.deepEqual(L({ venue: "amm" }), [P]);
  assert.deepEqual(L({ venue: "curve" }), [Y, Z, X]);
  const r = ix.list({ tab: "volume", window: "h24", filters: { venue: "curve" }, limit: 1, offset: 1 });
  assert.equal(r.total, 3);
  assert.deepEqual(mints(r), [Z]);
});

test("mints mode keeps the order, skips unknown coins and ignores tab and filters", async () => {
  const { ix, X, Y } = await listWorld();
  const r = ix.list({ mints: [Y, mk(), X], tab: "graduated", filters: { minLiq: 1e12 } });
  assert.deepEqual(mints(r), [Y, X]);
  assert.equal(r.total, 2);
  assert.equal(r.coins[0]._rules, undefined, "internal fields do not leak");
  assert.ok(!Object.keys(r.coins[0]).some((k) => k[0] === "_"));
});

test("graduating is by curvePct desc among recent curve coins; graduated by completion time", async () => {
  const { ix, ctx, X, Y, Z, P, t } = await listWorld();
  const stale = mk(), done1 = mk(), done2 = mk();
  ix.addTrade(trade(stale, { rTok: CURVE_TOK * 0.05, t: t - 7200 }));
  ix.addTrade(trade(done1, {})); ix.addTrade(trade(done2, {}));
  ctx.storage.sql.exec("UPDATE coins SET complete = 1, completed_at = ? WHERE mint = ?", t - 500, done1);
  ctx.storage.sql.exec("UPDATE coins SET complete = 1, completed_at = ? WHERE mint = ?", t - 100, done2);
  ix.coins.clear(); ix.listCache.clear();
  assert.deepEqual(mints(ix.list({ tab: "graduating" })), [Y, X, Z]); // curve 80, 50, 10; not the stale one, not the AMM coin, not completed
  const g = ix.list({ tab: "graduated" });
  assert.deepEqual(mints(g), [done2, done1]);
  assert.equal(g.coins[0].completedAt, t - 100);
  assert.ok(g.coins[0].curvePct === 100);
  assert.ok(!mints(ix.list({ tab: "graduating" })).includes(P));
});

test("traders: sorted by traded USD, dev flag, netUsd, since; devSold flag and trades filter", async () => {
  const { ix } = await makeIndexer();
  const t = NOW(), M = mk(), dev = mk(), A = mk(), B = mk();
  ix.addTrade(trade(M, { user: dev, creator: dev, side: "buy", sol: 2e9, tokens: 4e12, t: t - 200 }));
  ix.addTrade(trade(M, { user: A, side: "buy", sol: 10e9, tokens: 1e12, t: t - 150 }));
  ix.addTrade(trade(M, { user: B, side: "buy", sol: 1e9, tokens: 1e12, t: t - 100 }));
  ix.addTrade(trade(M, { user: B, side: "sell", sol: 1.5e9, tokens: 1e12, t: t - 50 }));
  assert.ok(!ix.coin(M).flags.some((f) => f.id === "devSold"));
  const r = ix.traders(M);
  assert.deepEqual(r.traders.map((x) => x.wallet), [A, B, dev]);
  assert.deepEqual(r.traders.map((x) => x.dev), [false, false, true]);
  const b = r.traders[1];
  assert.equal(b.buys, 1); assert.equal(b.sells, 1);
  assert.ok(Math.abs(b.boughtUsd - 100) < 1e-9 && Math.abs(b.soldUsd - 150) < 1e-9 && Math.abs(b.netUsd - 50) < 1e-9);
  assert.equal(b.tokensBought, 1e6); // 1e12 raw at 6 decimals
  assert.equal(b.firstT, t - 100); assert.equal(b.lastT, t - 50);
  assert.ok(r.since <= t && r.since >= t - 6 * 3600);
  assert.equal(ix.traders(mk()), null);
  const tr = ix.trades(M, B);
  assert.deepEqual(tr.trades.map((x) => x.side), ["sell", "buy"]);
  assert.ok(ix.trades(M).trades.find((x) => x.user === dev).dev);
  assert.ok(!ix.trades(M).trades.find((x) => x.user === A).dev);
  ix.addTrade(trade(M, { user: dev, side: "sell", sol: 1e9, tokens: 1e12, t: t - 10 }));
  const f = ix.coin(M).flags.find((x) => x.id === "devSold");
  assert.equal(f.level, "warn");
  assert.equal(f.text, "The creator has sold 25% of what they bought in the time we've watched.");
});

test("holders: labels the curve and pool, top10Pct excludes them, one RPC round per minute, 502 on RPC error", async () => {
  const { ix, ctx } = await makeIndexer();
  const M = mk(), curve = mk(), pool = mk();
  ix.addTrade(trade(M));
  ctx.storage.sql.exec("UPDATE coins SET curve = ?, pool = ? WHERE mint = ?", curve, pool, M);
  ix.coins.clear();
  const owners = [curve, pool, ...Array.from({ length: 12 }, () => mk())];
  const accts = owners.map(() => mk());
  const amounts = [400e12, 300e12, ...Array.from({ length: 12 }, () => 10e12)]; // raw, 6 decimals; supply 1e15
  let fail = false;
  const f = mockFetch((_u, _i, b) => {
    if (fail) return { error: { message: "boom" } };
    if (b.method === "getTokenLargestAccounts") return { result: { value: accts.slice(0, 20).map((address, i) => ({ address, amount: String(amounts[i]) })) } };
    if (b.method === "getTokenSupply") return { result: { value: { amount: "1000000000000000", decimals: 6 } } };
    if (b.method === "getMultipleAccounts") return { result: { value: b.params[0].map((a) => ({ data: { parsed: { info: { owner: owners[accts.indexOf(a)] } } } })) } };
    throw new Error("unexpected " + b.method);
  });
  try {
    const r = await ix.holders(M);
    assert.equal(r.holders.length, 14);
    assert.equal(r.holders[0].label, "curve"); assert.equal(r.holders[1].label, "pool"); assert.equal(r.holders[2].label, null);
    assert.equal(r.holders[0].pct, 40);
    assert.equal(r.holders[0].amount, 400e6);
    assert.equal(r.supply, 1e9);
    assert.ok(Math.abs(r.top10Pct - 10) < 1e-9, "10 plain holders of 1% each: " + r.top10Pct);
    const calls = f.calls.length;
    await Promise.all([ix.holders(M), ix.holders(M), ix.holders(M)]);
    assert.equal(f.calls.length, calls, "served from the 60 s cache");
    ix.holderCache.get(M).at -= 61_000;
    await ix.holders(M);
    assert.equal(f.calls.length, calls + 3, "refetched after 60 s");
    assert.equal((await ix.holders(mk())).status, 404);
    fail = true; ix.holderCache.clear();
    const bad = await ix.holders(M);
    assert.equal(bad.status, 502);
    assert.ok(!/rpc\.test|api-key/.test(bad.error));
    fail = false;
    assert.equal((await ix.holders(M)).holders.length, 14, "an error is not cached");
  } finally { f.restore(); }
});

test("route params: filters are numbers or ignored, mints validated, holders rate limited", async () => {
  const calls = [];
  const stub = { list: (a) => { calls.push(a); return { coins: [] }; }, trades: (m, mk) => { calls.push({ m, mk }); return { trades: [] }; }, holders: async () => ({ holders: [], top10Pct: 0, supply: 0, at: 1 }), traders: () => null };
  const keys = [];
  const env = { INDEXER: { idFromName: () => 1, get: () => stub }, RL: { limit: async ({ key }) => { keys.push(key); return { success: keys.length < 2 }; } } };
  const get = (path, headers = {}) => api.fetch(new Request("https://x.test" + path, { headers }), env);
  let r = await get("/api/coins?tab=graduating&minLiq=abc&maxLiq=-5&minVol=1e3&minTxns=&venue=x&profile=1&minAge=NaN&maxAge=Infinity");
  assert.equal(r.status, 200);
  assert.equal(calls[0].tab, "graduating");
  assert.deepEqual(calls[0].filters, { maxLiq: 0, minVol: 1000, profile: true });
  assert.deepEqual(filters(new URLSearchParams("venue=amm&minMcap=1e30")), { venue: "amm", minMcap: 1e15 });
  const [a, b] = [mk(), mk()];
  r = await get(`/api/coins?mints=${b},${a}`);
  assert.deepEqual(calls[1].mints, [b, a]);
  r = await get("/api/coins?mints=" + Array.from({ length: 51 }, mk).join(","));
  assert.equal(r.status, 400);
  r = await get(`/api/coins?mints=${a},nope`);
  assert.equal(r.status, 400);
  r = await get("/api/coins?mints=" + Array.from({ length: 50 }, mk).join(","));
  assert.equal(r.status, 200);
  r = await get(`/api/trades/${a}?maker=bad`);
  assert.equal(r.status, 400);
  r = await get(`/api/trades/${a}?maker=${b}`);
  assert.deepEqual(calls.at(-1), { m: a, mk: b });
  assert.equal((await get(`/api/traders/${a}`)).status, 404);
  assert.equal((await get("/api/traders/nope")).status, 400);
  r = await get(`/api/holders/${a}`, { "cf-connecting-ip": "1.2.3.4" });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "public, max-age=60");
  r = await get(`/api/holders/${a}`, { "cf-connecting-ip": "1.2.3.4" });
  assert.equal(r.status, 429);
  assert.deepEqual(keys, ["holders:1.2.3.4", "holders:1.2.3.4"]);
});

test("lean Makers counts equal the exact per-wallet counts on random trades, and its cap moves the horizon", async () => {
  const { Makers } = await import("../src/wallets.js");
  const t = NOW(), ws = new WalletStats(t - 30000, 1e9, 86400), mk2 = new Makers(t - 30000, 1e9, 86400);
  for (let i = 0; i < 5000; i++) {
    const mint = "M" + (i % 7), w = "w" + Math.floor(Math.random() * 900), side = Math.random() < 0.5 ? "buy" : "sell";
    const at = t - Math.floor(Math.random() * 25000 / 60) * 60 - 1; // minute-aligned (Makers keeps minutes)
    ws.add(mint, w, side, 1, 1, at); mk2.add(mint, w, side, at);
  }
  for (let i = 0; i < 7; i++) {
    const a = ws.counts("M" + i, t), b = mk2.counts("M" + i, t);
    for (const k of ["m5", "h1", "h6"]) assert.deepEqual(b[k], a[k], `M${i} ${k}`);
  }
  const small = new Makers(t - 3600, 100, 86400);
  for (let i = 0; i < 300; i++) small.add("X", "w" + i, "buy", t - 3000 + i * 10);
  small.prune(t);
  assert.ok(small.size <= 100 && small.window(t) < 3600, `size ${small.size} window ${small.window(t)}`);
});
