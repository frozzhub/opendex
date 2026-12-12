// The screener filters: one spec for the API and the panel, and how each one reads a coin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeIndexer, addr } from "./review-helpers.mjs";
import { parseFilters, filterQuery, countFilters, RANGES } from "../public/js/filterspec.js";
import { earlyHold, SNIPE_SECS } from "../src/rules.js";
import { linkKey } from "../src/chain.js";
const { GET } = await import("../src/indexer.js");

test("parseFilters: numbers clamp, only signed ranges go negative, words split, bad choices drop; filterQuery round-trips", () => {
  const f = parseFilters(new URLSearchParams("minChange=-50&maxNet=-1000&minLiq=-5&maxTop10=30&minAge=abc&q=Cat, DOG ,,&ex=rug&launch=pump&venue=moon&x=1&original=0"));
  assert.deepEqual(f, { minChange: -50, maxNet: -1000, minLiq: 0, maxTop10: 30, launch: "pump", x: true, q: ["cat", "dog"], ex: ["rug"] });
  assert.deepEqual(parseFilters(filterQuery(f)), f);
  assert.deepEqual(countFilters(f), { all: 8, metrics: 4, audit: 1, socials: 1 });
  assert.equal(parseFilters(new URLSearchParams("q=" + Array.from({ length: 20 }, (_, i) => "w" + i).join(","))).q.length, 10);
});

test("every range in the spec has a reader", () => {
  for (const r of RANGES) assert.equal(typeof GET[r.k], "function", r.k);
});

test("earlyHold: what the creator and the first-15-second buyers still hold, from their trades", () => {
  const T = 1000, supply = 1e15;
  const e = new Map([
    ["dev", { first: T, buys: 1, bTok: 50e12, sTok: 20e12 }], // 3%
    ["snipe", { first: T + SNIPE_SECS, buys: 2, bTok: 40e12, sTok: 0 }], // 4%
    ["sold", { first: T + 2, buys: 1, bTok: 10e12, sTok: 12e12 }], // sold more than bought here: 0, never negative
    ["late", { first: T + SNIPE_SECS + 1, buys: 1, bTok: 90e12, sTok: 0 }],
  ]);
  const r = earlyHold(e, new Set(["dev"]), T, supply);
  assert.ok(Math.abs(r.devPct - 3) < 1e-9 && Math.abs(r.sniperPct - 4) < 1e-9, JSON.stringify(r));
  assert.equal(earlyHold(e, new Set(), T, 0), null);
});

test("linkKey: one spelling per account, so reused socials match", () => {
  assert.equal(linkKey("https://twitter.com/SatInu/"), "https://x.com/satinu");
  assert.equal(linkKey("https://www.x.com/satinu?s=20"), "https://x.com/satinu");
  assert.equal(linkKey("https://telegram.me/Chat"), "https://t.me/chat");
  assert.equal(linkKey("nope"), null);
});

test("list filters: launchpad, keywords, signed change, socials, original links, dev history, holders and snipers", async () => {
  const { ix } = await makeIndexer();
  const T = Math.floor(Date.now() / 1000) - 120;
  ix.wallets.startedAt = T - 60; // watched since before these launches
  ix.solUsd = 100;
  const coin = (n, sym, name, source, creator, extra = {}) => {
    const m = addr(n);
    ix.ensureCoin(m, source);
    ix.sql.exec("UPDATE coins SET symbol = ?, name = ?, supply = 1e15, created_at = ?, creator = ? WHERE mint = ?", sym, name, T, creator, m);
    for (const [k, v] of Object.entries(extra)) ix.sql.exec(`UPDATE coins SET ${k} = ? WHERE mint = ?`, v, m);
    ix.coins.delete(m);
    for (let i = 0; i < 30; i++) ix.addTrade({ sig: `f${n}-${i}`, slot: 1, t: T + i * 3, mint: m, side: "buy", sol: 1e9, tokens: 1e12, reserveSol: 30e9, reserveTokens: 1e15, liqSol: 60e9, user: i < 3 ? creator : addr(300 + n * 40 + i), creator: null, source, pool: source === "pump" ? null : addr(900 + n) });
    return m;
  };
  const dev = addr(500), serial = addr(501);
  const A = coin(1, "CAT", "Space Cat", "pump", dev, { x: "https://x.com/spacecat", links_at: T });
  const B = coin(2, "RUG", "Cat Rug", "pumpswap", serial, { x: "https://x.com/spacecat", tg: "https://t.me/rug", links_at: T, mint_auth: addr(777), meta_at: T });
  const C = coin(3, "DOG", "Plain Dog", "pump", serial, { links_at: T });
  ix.sql.exec("INSERT INTO coins (mint, creator, source, complete) VALUES (?, ?, 'pump', 1)", addr(4), serial); // an older coin of the same creator that graduated
  ix.refreshStats();
  ix.keepHolders(C, 70, 12);
  ix.closeMinutes(T + 120);
  ix.recomputeSome(T + 120, 100);
  const L = (f) => ix.list({ tab: "volume", window: "h1", limit: 50, filters: { suspect: true, ...f } }).coins.map((c) => c.mint).sort();
  const S = (...m) => m.sort();

  assert.deepEqual(L({}), S(A, B, C));
  assert.deepEqual(L({ launch: "pump" }), S(A, C));
  assert.deepEqual(L({ launch: "other" }), [B]);
  assert.deepEqual(L({ q: ["cat"] }), S(A, B), "name or symbol");
  assert.deepEqual(L({ q: ["cat"], ex: ["rug"] }), [A]);
  assert.deepEqual(L({ x: true }), S(A, B));
  assert.deepEqual(L({ tg: true }), [B]);
  assert.deepEqual(L({ social: true }), S(A, B), "C was read and has none");
  assert.deepEqual(L({ original: true }), [], "A and B share one X link, C has no links");
  assert.deepEqual(L({ revoked: true }), S(A, C), "B's mint authority is live");
  assert.deepEqual(L({ minDevCoins: 2 }), S(B, C), "serial made B, C and the graduated one");
  assert.deepEqual(L({ minDevGrads: 1 }), S(B, C));
  assert.deepEqual(L({ maxTop10: 40 }), [], "only C was read, at 70%: unread coins never pass");
  assert.deepEqual(L({ minTop10: 50 }), [C]);
  assert.deepEqual(L({ minDev: 10 }), [C], "C from its holder read; A's dev holds 3% from trades");
  assert.deepEqual(L({ minDev: 0.29, maxDev: 0.31 }), S(A, B), "A's and B's creators bought 3 of 1,000 tokens: 0.3% of supply; C's holder read wins");
  assert.deepEqual(L({ minSnipers: 0.29 }), S(A, B, C), "three non-creator buyers in the first 15 s each still hold 0.1%");
  assert.deepEqual(L({ minSnipers: 0.31 }), []);
  assert.deepEqual(L({ minChange: -1, maxChange: 1 }), L({}), "flat price: change 0 passes a signed range around it");
  assert.deepEqual(L({ maxAge: 1 }), [], "minutes: launched over a minute ago");
  assert.deepEqual(L({ minAge: 1, maxAge: 10 }), S(A, B, C));
  assert.deepEqual(L({ maxGrad: 60 }), [], "none graduated");

  const a = ix.list({ mints: [A] }).coins[0];
  assert.deepEqual(a.links, { x: "https://x.com/spacecat", telegram: null, website: null });
  assert.equal(a.originalLinks, false);
  assert.equal(a.devCoins, 1);
  assert.equal(a.revoked, true);
});

test("background holder reads: a coin the RPC fails on is skipped for 10 minutes, so it can't block the queue", async () => {
  const { ix } = await makeIndexer();
  const [A, B] = [addr(61), addr(62)];
  for (const m of [A, B]) ix.ensureCoin(m, "pump");
  const row = (mint) => ({ mint, suspect: [], _top10At: 0 });
  ix.watched = () => [row(A), row(B)];
  const seen = [];
  ix.fetchHolders = async (c) => { seen.push(c.mint); throw new Error("429 api-key=secret"); };
  const t = Math.floor(Date.now() / 1000);
  await ix.holderCheck(t);
  await ix.holderCheck(t + 15);
  await ix.holderCheck(t + 30);
  assert.deepEqual(seen, [A, B], "A, then B, then nothing until A's 10 minutes pass");
  assert.equal(ix.h.bg.holders.fail, 2);
  assert.ok(!ix.h.bg.holders.err.includes("secret"));
  await ix.holderCheck(t + 601);
  assert.deepEqual(seen, [A, B, A]);
});

test("watched: trending, graduating and graduated coins taken in turns, each list in its own order", async () => {
  const { ix } = await makeIndexer();
  const t = Math.floor(Date.now() / 1000);
  const r = (mint, o) => ({ mint, _lastT: t, listed: false, complete: false, curvePct: 0, vol: { h1: 0 }, ...o });
  ix.sums = { at: Date.now(), rows: [
    r("T1", { listed: true, vol: { h1: 5 } }), r("T2", { listed: true, vol: { h1: 9 } }), r("T3", { listed: true, vol: { h1: 1 } }),
    r("G1", { curvePct: 60 }), r("G2", { curvePct: 95 }), r("low", { curvePct: 20 }),
    r("D1", { complete: true, completedAt: t - 100 }), r("old", { complete: true, completedAt: t - 90000 }), r("quiet", { listed: true, _lastT: t - 4000 }),
  ] };
  assert.deepEqual(ix.watched(t).map((x) => x.mint), ["T2", "G2", "D1", "T1", "G1", "T3"]);
});
