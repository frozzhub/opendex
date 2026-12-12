// Review findings in src/indexer.js and src/index.js, run against the real Durable Object class in Node (see review-helpers.mjs).
// Every test except the harness sanity check fails on the reviewed code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeIndexer, PUMP, PUMPSWAP, WSOL, frame, data, note, addr, wallet, signProfile, mockFetch, poolAccountB64 } from "./review-helpers.mjs";

const nowS = () => Math.floor(Date.now() / 1000);
const MINT = addr(21);
const pumpTrade = (v) => data("TradeEvent", { mint: MINT, sol: 1e9, tokens: 1e12, isBuy: 1, user: addr(30), ts: nowS(), vSol: 30e9, vTok: 1e15, rSol: 30e9, quote: WSOL, ...v });
const SUPPLY = "1000000000000000";
// DAS knows nothing; balance reads say: supply 1e15 raw, and each wallet in bal holds that much (others none)
const dasEmpty = (bal = {}) => mockFetch((_u, _i, b) => (b?.method === "getAssetBatch" ? { result: [] }
  : b?.method === "getTokenSupply" ? { result: { value: { amount: SUPPLY, decimals: 6 } } }
  : b?.method === "getTokenAccountsByOwner" ? { result: { value: bal[b.params[0]] ? [{ account: { data: { parsed: { info: { tokenAmount: { amount: bal[b.params[0]] } } } } } }] : [] } }
  : { result: null }));

test("a wallet holding 0.1% of supply may sign a profile, one token less may not; the profile says holder and the share", async () => {
  const fan = await wallet(), short = await wallet(), owner = await wallet();
  const f = dasEmpty({ [fan.addr]: "1000000000000", [short.addr]: "999999999999" }); // exactly 0.1%, and 1 raw unit under
  try {
    const { ix } = await makeIndexer();
    ix.ingest(note(frame(PUMP, data("CreateEvent", { name: "x", symbol: "X", uri: "", mint: MINT, curve: addr(80), user: owner.addr, creator: owner.addr, ts: nowS() }))));
    ix.ingest(note(frame(PUMP, pumpTrade({ creator: owner.addr }))));
    const no = await ix.saveProfile(await signProfile(short, MINT, nowS(), { description: "almost" }));
    assert.equal(no.status, 403);
    assert.match(no.error, /0\.1%/);
    const ok = await ix.saveProfile(await signProfile(fan, MINT, nowS(), { description: "community" }));
    assert.equal(ok.status, 200, ok.error);
    assert.equal(ok.profile.role, "holder");
    assert.equal(ok.profile.holdingPct, 0.1);
    assert.deepEqual(await ix.signer(MINT, short.addr), { role: "holder", holdingPct: 0.0999, needPct: 0.1, canSign: false });
    assert.equal((await ix.signer(MINT, owner.addr)).role, "creator", "the creator needs no balance");
    const own = await ix.saveProfile(await signProfile(owner, MINT, nowS() + 1, { description: "dev" }));
    assert.equal(own.status, 200);
    assert.equal(own.profile.role, "creator");
    assert.equal(own.profile.holdingPct, undefined);
  } finally { f.restore(); }
});

test("review harness sanity: a pump trade shows up in summary (passes)", async () => {
  const { ix } = await makeIndexer();
  ix.ingest(note(frame(PUMP, pumpTrade({}))));
  const s = ix.summary(MINT);
  assert.ok(s, "summary exists");
  assert.ok(Math.abs(s.priceSol - 1e-6) < 1e-15, "1 SOL for 1M tokens = 0.000001 SOL each, got " + s.priceSol);
  assert.equal(s.txns.m5.buys, 1);
});

test("review: a second, attacker-made PumpSwap pool for the same mint cannot set its price, liquidity or pool", async () => {
  const { ix } = await makeIndexer();
  const real = addr(40), fake = addr(41), attacker = addr(42);
  // Real pool: 85 SOL / 200M tokens. Trade 1 SOL for 2.35M tokens.
  ix.ingest(note(frame(PUMPSWAP,
    data("CreatePoolEvent", { ts: nowS(), creator: addr(43), baseMint: MINT, quoteMint: WSOL, baseDec: 6, quoteDec: 9, pool: real, coinCreator: addr(44) }),
    data("BuyEvent", { ts: nowS(), baseOut: 2_350_000e6, poolBase: 200_000_000e6, poolQuote: 85e9, quoteIn: 1e9, quoteInLp: 1e9, pool: real, user: addr(45), coinCreator: addr(44) }))));
  const before = ix.summary(MINT);
  // Attacker creates their own pool (permissionless) with 0.01 SOL against 1 raw token and buys 1 raw unit.
  ix.ingest(note(frame(PUMPSWAP,
    data("CreatePoolEvent", { ts: nowS(), creator: attacker, baseMint: MINT, quoteMint: WSOL, baseDec: 6, quoteDec: 9, pool: fake, coinCreator: attacker }),
    data("BuyEvent", { ts: nowS(), baseOut: 1, poolBase: 2, poolQuote: 1e7, quoteIn: 1e7, quoteInLp: 1e7, pool: fake, user: attacker, coinCreator: attacker }))));
  const after = ix.summary(MINT);
  assert.ok(Math.abs(after.priceSol / before.priceSol - 1) < 0.01, `price moved from ${before.priceSol} to ${after.priceSol}`);
  assert.ok(after.liqUsd >= before.liqUsd * 0.99, `liquidity fell from ${before.liqUsd} to ${after.liqUsd}`);
});

test("review: a pump coin's pool is not taken from the first PumpSwap pool anyone creates for it", async () => {
  const { ix } = await makeIndexer();
  ix.ingest(note(frame(PUMP, data("CreateEvent", { name: "x", symbol: "X", uri: "", mint: MINT, curve: addr(50), user: addr(51), creator: addr(51), ts: nowS() }))));
  const fake = addr(52), attacker = addr(53);
  ix.ingest(note(frame(PUMPSWAP, data("CreatePoolEvent", { ts: nowS(), creator: attacker, baseMint: MINT, quoteMint: WSOL, baseDec: 6, quoteDec: 9, pool: fake, coinCreator: attacker }))));
  assert.notEqual(ix.coin(MINT).coin.pool, fake, "attacker's pool shown as the coin's pool (buy links)");
});

test("review: a coin_creator from someone else's PumpSwap pool cannot take over the profile", async () => {
  const f = dasEmpty();
  try {
    const { ix } = await makeIndexer();
    const owner = await wallet(), attacker = await wallet();
    ix.ingest(note(frame(PUMP, data("CreateEvent", { name: "x", symbol: "X", uri: "", mint: MINT, curve: addr(60), user: owner.addr, creator: owner.addr, ts: nowS() }))));
    ix.ingest(note(frame(PUMP, pumpTrade({ creator: owner.addr }))));
    // create_pool takes coin_creator as a plain argument (pump_amm IDL); the attacker passes their own key.
    const fake = addr(61);
    ix.ingest(note(frame(PUMPSWAP,
      data("CreatePoolEvent", { ts: nowS(), creator: attacker.addr, baseMint: MINT, quoteMint: WSOL, baseDec: 6, quoteDec: 9, pool: fake, coinCreator: attacker.addr }),
      data("BuyEvent", { ts: nowS(), baseOut: 1000, poolBase: 1e6, poolQuote: 1e8, quoteIn: 1e5, quoteInLp: 1e5, pool: fake, user: attacker.addr, coinCreator: attacker.addr }))));
    const r = await ix.saveProfile(await signProfile(attacker, MINT, nowS(), { description: "rugged", website: "https://evil.example" }));
    assert.equal(r.status, 403, "attacker saved a profile as role " + r.profile?.role);
  } finally { f.restore(); }
});

test("review: a notification re-run after its unknown pool resolves does not count its other trades twice", async () => {
  const { ix } = await makeIndexer();
  const pool = addr(70), other = addr(71);
  const f = mockFetch((_u, _i, b) => (b?.method === "getMultipleAccounts"
    ? { result: { value: b.params[0].map(() => ({ owner: PUMPSWAP, data: [poolAccountB64(other, WSOL, null), "base64"] })) } }
    : { result: null }));
  try {
    // One arb transaction: a pump.fun buy of MINT and a PumpSwap buy on a pool we have not seen yet.
    ix.ingest(note([...frame(PUMP, pumpTrade({})),
      ...frame(PUMPSWAP, data("BuyEvent", { ts: nowS(), baseOut: 1e9, poolBase: 1e12, poolQuote: 50e9, quoteIn: 1e8, quoteInLp: 1e8, pool, user: addr(72) }))]));
    await ix.resolvePools();
  } finally { f.restore(); }
  assert.equal(ix.minutes.open(MINT).buys, 1, "the pump buy was counted twice");
  assert.equal(ix.live.get(MINT).ring.length, 1);
});

test("review: a coin quiet for 5 minutes keeps its 1h/24h volume, txns and trending listing", async () => {
  const { ix } = await makeIndexer();
  const T0 = Math.floor(nowS() / 60) * 60 - 3000;
  for (let i = 0; i < 25; i++) ix.addTrade({ sig: "s" + i, slot: 1, t: T0 + i, mint: MINT, side: i < 10 ? "buy" : "sell", sol: 1e9, tokens: 1e12, reserveSol: 30e9, reserveTokens: 1e15, liqSol: 30e9, user: addr(80), creator: null, source: "pump", pool: null });
  ix.closeMinutes(T0 + 120);
  ix.recomputeSome(T0 + 120, 100);
  const fresh = ix.summary(MINT, T0 + 120);
  assert.equal(fresh.txns.h1.buys, 10);
  assert.equal(fresh.listed, true);
  const later = ix.summary(MINT, T0 + 300); // trades are 5 minutes old, well inside 1h and 24h
  assert.equal(later.txns.h1.buys, 10, "1h buys dropped to " + later.txns.h1.buys);
  assert.ok(later.vol.h24 > 0, "24h volume shows 0");
  assert.equal(later.listed, true, "coin left trending after 2 quiet minutes");
});

test("review: trending score does not depend on whether the SOL/USD price has loaded", async () => {
  const { ix } = await makeIndexer();
  for (let i = 0; i < 25; i++) ix.ingest(note(frame(PUMP, pumpTrade({ isBuy: i < 10 ? 1 : 0 }))));
  ix.solUsd = 150;
  const withUsd = ix.summary(MINT).score;
  ix.solUsd = 0;
  const noUsd = ix.summary(MINT).score;
  assert.ok(withUsd > 0);
  assert.equal(noUsd, withUsd, "score is 0 until Jupiter answers, so trending sorts by mint address");
});

test("review: a bad profile POST does not spend a Helius DAS call before the signature is checked", async () => {
  const { ix } = await makeIndexer();
  ix.ingest(note(frame(PUMP, pumpTrade({}))));
  const f = dasEmpty();
  try {
    const r = await ix.saveProfile({ mint: MINT, signer: addr(90), issued: nowS(), fields: {}, signature: Buffer.alloc(64).toString("base64") });
    assert.notEqual(r.status, 200);
    assert.equal(f.calls.length, 0, "unauthenticated POST made " + f.calls.length + " RPC call(s)");
  } finally { f.restore(); }
});

test("review: two profile updates in flight together cannot leave the older one stored", async () => {
  const f = dasEmpty();
  try {
    const { ix } = await makeIndexer();
    const owner = await wallet();
    ix.ingest(note(frame(PUMP, pumpTrade({ creator: owner.addr }))));
    const t = nowS();
    const newer = await signProfile(owner, MINT, t - 5, { description: "new" });
    const older = await signProfile(owner, MINT, t - 20, { description: "old" });
    const [a, b] = await Promise.all([ix.saveProfile(newer), ix.saveProfile(older)]);
    assert.equal(a.status, 200);
    assert.equal(ix.profile(MINT).issued, t - 5, `stored issued ${ix.profile(MINT).issued}, second save status ${b.status}`);
  } finally { f.restore(); }
});

test("review: closing minutes loses no candles when the SQLite write fails once", async () => {
  const { ix, ctx } = await makeIndexer();
  const T0 = Math.floor(nowS() / 60) * 60 - 600;
  ix.addTrade({ sig: "s", slot: 1, t: T0, mint: MINT, side: "buy", sol: 1e9, tokens: 1e12, reserveSol: 30e9, reserveTokens: 1e15, liqSol: 30e9, user: addr(80), creator: null, source: "pump", pool: null });
  const exec = ctx.storage.sql.exec;
  let failed = false;
  ctx.storage.sql.exec = (q, ...p) => { if (!failed && q.startsWith("INSERT INTO candles")) { failed = true; throw new Error("SQLITE_BUSY"); } return exec(q, ...p); };
  assert.throws(() => ix.closeMinutes(T0 + 120));
  ix.closeMinutes(T0 + 125);
  const n = ctx.storage.sql.exec("SELECT count(*) AS n FROM candles").toArray()[0].n;
  assert.equal(n, 1, "the closed minute was dropped from memory before it was written");
});

test("review: a subscription that never delivers an event is reconnected", async () => {
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  const sockets = [];
  const f = mockFetch((u, init) => {
    if (init.headers?.Upgrade === "websocket") {
      const ws = { sent: [], closed: false, l: {}, accept() {}, send(m) { this.sent.push(m); }, close() { this.closed = true; }, addEventListener(k, fn) { this.l[k] = fn; } };
      sockets.push(ws);
      return { status: 101, webSocket: ws };
    }
    return new Response("no", { status: 500 });
  });
  try {
    const { ix } = await makeIndexer();
    await ix.alarm();
    assert.equal(sockets.length, 1);
    // Helius answers the subscribe with an error (plan limit, bad filter) and then stays silent.
    sockets[0].l.message({ data: JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "subscription refused" } }) });
    offset = 120_000;
    await ix.alarm();
    assert.ok(sockets.length >= 2, "still 'connected' to a dead subscription; health: " + JSON.stringify({ connected: ix.health().connected, lagSec: ix.health().lagSec }));
  } finally { f.restore(); Date.now = realNow; }
});

test("review: /api/health never shows any part of the RPC api key", async () => {
  const f = mockFetch(() => { throw new Error("connect wss://rpc.test/?api-key=0a1bsecretpart failed"); });
  try {
    const { ix } = await makeIndexer();
    await ix.alarm();
    assert.ok(!/secretpart/.test(ix.health().error || ""), "health.error = " + ix.health().error);
  } finally { f.restore(); }
});

test("review: search does not scan the whole coins table", async () => {
  const { ix, ctx } = await makeIndexer();
  ix.search("bo");
  const q = ctx.storage.sql.log.find((s) => s.startsWith("SELECT mint FROM coins WHERE"));
  const plan = ctx.storage.sql.db.prepare("EXPLAIN QUERY PLAN " + q).all("bo", "bo%", "bo%").map((r) => r.detail);
  assert.ok(!plan.includes("SCAN coins"), "plan: " + plan.join(" | ") + " (coins is never pruned; GET /api/search has no rate limit)");
});
