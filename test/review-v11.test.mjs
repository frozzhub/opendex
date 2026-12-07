// Adversarial review of the API v1.1 backend (7d82d6e..9175eb6). Each test proves one finding and fails until it is fixed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeIndexer, addr, mockFetch, PUMP, b58encode } from "./review-helpers.mjs";
import { b58decode } from "../src/profile.js";

const NOW = () => Math.floor(Date.now() / 1000);
const CURVE_TOK = 793_100_000e6;
let n = 0;
const mk = () => addr(200 + (n++ % 50)); // valid, distinct within a test
const trade = (mint, o = {}) => ({ sig: "r" + n++, slot: 1, t: NOW() - 100, mint, side: "buy", sol: 1e9, tokens: 1e12, reserveSol: 30e9, reserveTokens: 1e15, liqSol: 30e9, user: addr(80), creator: null, source: "pump", pool: null, ...o });
const settle = (ix, t = NOW()) => { ix.closeMinutes(t); ix.recomputeSome(t, 1000); };

// ---- ed25519 on-curve check + Solana PDA, so the test knows the real bonding-curve address ----
const P = 2n ** 255n - 19n;
const pw = (b, e) => { let r = 1n; b %= P; while (e) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; } return r; };
const D = (P - (121665n * pw(121666n, P - 2n)) % P) % P; // JS % keeps the sign; a negative D gave wrong PDAs for about half of all mints
function onCurve(bytes) {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
  if (y >= P) return false;
  const u = (y * y - 1n + P) % P, v = (D * y * y + 1n) % P;
  const x = (u * pw(v, 3n) % P) * pw(u * pw(v, 7n), (P - 5n) / 8n) % P;
  const vx2 = (v * x * x) % P;
  return vx2 === u || vx2 === (P - u) % P;
}
function pda(seeds, program) {
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash("sha256");
    for (const s of seeds) h.update(s);
    h.update(Buffer.from([bump])).update(b58decode(program)).update("ProgramDerivedAddress");
    const out = h.digest();
    if (!onCurve(out)) return b58encode(new Uint8Array(out));
  }
}
const bondingCurve = (mint) => pda([Buffer.from("bonding-curve"), b58decode(mint)], PUMP);

test("review: tab orders that ignore the window share one list cache entry (memory + CPU)", async () => {
  const { ix } = await makeIndexer();
  for (const tab of ["trending", "new", "graduating", "graduated"]) for (const window of ["m5", "h1", "h6", "h24"]) ix.list({ tab, window });
  // 16 entries today: each holds its own copy of up to 40k summaries (now with spark, makers and _counts) and each is rebuilt every 3 s
  assert.equal(ix.listCache.size, 4, `listCache keys: ${[...ix.listCache.keys()].join(" ")}`);
});

test("review: a late write into a pre-migration minute (bv NULL) does not turn its old volume into sells", async () => {
  const { ix, ctx } = await makeIndexer();
  const t = NOW(), M = mk(), minute = Math.floor((t - 600) / 60) * 60;
  ix.addTrade(trade(M, { t: t - 100 }));
  settle(ix, t);
  // a v1 row: 5 SOL of volume, split unknown
  ctx.storage.sql.exec("INSERT INTO candles (mint, t, o, h, l, c, v, buys, sells, bv) VALUES (?, ?, 1e-9, 1e-9, 1e-9, 1e-9, 5, 3, 2, NULL)", M, minute);
  // the new version upserts a late 1 SOL buy into that same minute (closedUpTo is empty after a restart, and pruned after an hour)
  ix.writeCandles([{ mint: M, t: minute, o: 1e-9, h: 1e-9, l: 1e-9, c: 1e-9, v: 1, bv: 1, buys: 1, sells: 0 }]);
  ix.recompute.add(M); ix.recomputeSome(t, 10);
  const s = ix.summary(M, t);
  const row = ctx.storage.sql.exec("SELECT v, bv FROM candles WHERE mint = ? AND t = ?", M, minute).toArray()[0];
  assert.ok(s._sellVol.h1 < 1e-6, `the 5 SOL of unknown split is now reported as ${s._sellVol.h1} USD of sells (row v=${row.v} bv=${row.bv})`);
});

test("review: devSold does not claim a percentage when the creator bought nothing while we watched", async () => {
  const { ix } = await makeIndexer();
  const M = mk(), dev = mk();
  ix.addTrade(trade(M, { user: dev, creator: dev, side: "sell", tokens: 1e12 })); // creator sells tokens bought before we started
  const f = ix.coin(M).flags.find((x) => x.id === "devSold");
  assert.ok(f, "flag is raised");
  assert.ok(!/\d+%/.test(f.text), `text claims a share of a zero buy: "${f.text}"`);
});

test("review: holders labels the bonding curve of a pump coin we first saw trading (no CreateEvent)", async () => {
  const { ix } = await makeIndexer();
  const M = mk();
  ix.addTrade(trade(M)); // every coin created before the indexer started, or while it was down, arrives this way: coins.curve stays NULL
  const curve = bondingCurve(M);
  const owners = [curve, ...Array.from({ length: 10 }, () => mk())];
  const accts = owners.map(() => mk());
  const amounts = [700e12, ...Array.from({ length: 10 }, () => 10e12)];
  const f = mockFetch((_u, _i, b) => {
    if (b.method === "getTokenLargestAccounts") return { result: { value: accts.map((address, i) => ({ address, amount: String(amounts[i]) })) } };
    if (b.method === "getTokenSupply") return { result: { value: { amount: "1000000000000000", decimals: 6 } } };
    if (b.method === "getMultipleAccounts") return { result: { value: b.params[0].map((a) => ({ data: { parsed: { info: { owner: owners[accts.indexOf(a)] } } } })) } };
  });
  try {
    const r = await ix.holders(M);
    assert.equal(r.holders[0].label, "curve", "the curve's 70% is shown as a plain holder");
    assert.ok(Math.abs(r.top10Pct - 10) < 1e-9, `top10Pct ${r.top10Pct} counts the curve`);
  } finally { f.restore(); }
});

test("review: curvePct and the graduating tab survive a Durable Object restart", async () => {
  const { ix, ctx } = await makeIndexer();
  const t = NOW(), M = mk();
  ix.addTrade(trade(M, { rTok: CURVE_TOK / 2, t: t - 100 }));
  settle(ix, t);
  assert.ok(Math.abs(ix.summary(M, t).curvePct - 50) < 1e-9);
  const { Indexer } = await import("../src/indexer.js");
  const ix2 = new Indexer(ctx, ix.env); // a deploy or eviction: memory is gone, SQLite stays
  await ctx.ready;
  ix2.solUsd = 100;
  ix2.recomputeSome(t, 1000);
  assert.ok(ix2.summary(M, t), "coin is back in live from its candles");
  assert.equal(ix2.summary(M, t).curvePct, 50, "curvePct is null until the coin trades again");
  assert.deepEqual(ix2.list({ tab: "graduating" }).coins.map((c) => c.mint), [M]);
});

test("review: holders has a global RPC budget, not only 120/min per IP", async () => {
  const { ix } = await makeIndexer();
  const seen = Array.from({ length: 40 }, (_, i) => addr(150 + i));
  for (const m of seen) ix.addTrade(trade(m));
  const f = mockFetch((_u, _i, b) => {
    if (b.method === "getTokenLargestAccounts") return { result: { value: [] } };
    if (b.method === "getTokenSupply") return { result: { value: { amount: "1", decimals: 6 } } };
    return { result: { value: [] } };
  });
  try {
    for (const m of seen) await ix.holders(m); // one IP inside its limit, a different known coin each time
    // each miss costs 2-3 RPC calls (getTokenLargestAccounts is a heavy call); many IPs multiply it with no ceiling
    assert.ok(f.calls.length <= 30, `${f.calls.length} RPC calls for 40 requests in one minute`);
  } finally { f.restore(); }
});

test("review: traders totals do not start before `since`", async () => {
  const { ix } = await makeIndexer();
  const t = NOW(), M = mk(), W = mk();
  ix.wallets.startedAt = t - 8 * 3600;
  for (let h = 7; h >= 0; h--) { ix.addTrade(trade(M, { user: W, t: t - h * 3600 - 30 })); ix.wallets.prune(t - h * 3600); } // active every hour, never aged out
  const r = ix.traders(M);
  const w = r.traders.find((x) => x.wallet === W);
  assert.equal(w.buys, 8);
  assert.ok(w.firstT >= r.since, `totals start at ${w.firstT}, ${r.since - w.firstT}s before since=${r.since}`);
});
