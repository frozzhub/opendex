// The fake-coin filter: seeded pools, dust churn, wash trading, ticker copies, top-10 holders and round-trip volume are hidden from lists unless asked for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { suspectSelf, tickerOwners, churnShare } from "../src/rules.js";
import { makeIndexer, addr } from "./review-helpers.mjs";

const coin = (o = {}) => ({ mint: "M", symbol: "X", source: "pumpswap", complete: true, liqUsd: 40_000, mcapUsd: 100_000,
  vol: { h1: 50_000 }, txns: { h1: { buys: 200, sells: 100 } }, makers: { h1: 120 }, ...o });

test("suspectSelf: seeded pool, dust churn and wash trading, each at its threshold", () => {
  assert.deepEqual(suspectSelf(coin()), []);
  assert.deepEqual(suspectSelf(coin({ liqUsd: 22_000, mcapUsd: 15_000 })), ["seeded"], "SHEEP on 2026-12-08: $22k liquidity on $15k mcap");
  assert.deepEqual(suspectSelf(coin({ source: "pump", complete: false, liqUsd: 9_000, mcapUsd: 8_000 })), [], "a coin on its curve is never 'seeded'");
  assert.deepEqual(suspectSelf(coin({ liqUsd: 1_000, mcapUsd: 2_000, vol: { h1: 434_000 } })), ["dust"], "SI on 2026-12-08");
  assert.deepEqual(suspectSelf(coin({ liqUsd: 1_999, mcapUsd: 5_000, vol: { h1: 20_000 } })), [], "exactly $20k is not over");
  assert.deepEqual(suspectSelf(coin({ txns: { h1: { buys: 7568, sells: 6711 } }, makers: { h1: 21 } })), ["wash"], "LCAI: 14k trades from 21 wallets");
  assert.deepEqual(suspectSelf(coin({ txns: { h1: { buys: 7568, sells: 6711 } }, makers: { h1: null } })), [], "unknown makers never flag");
  assert.deepEqual(suspectSelf(coin({ txns: { h1: { buys: 60, sells: 39 } }, makers: { h1: 1 } })), [], "under 100 trades never flags");
  assert.deepEqual(suspectSelf(coin({ txns: { h1: { buys: 6000, sells: 5662 } }, makers: { h1: 341 } })), ["wash"], "BEAT copy on 2026-12-12: 34 trades a wallet");
  assert.deepEqual(suspectSelf(coin({ txns: { h1: { buys: 6000, sells: 5767 } }, makers: { h1: 1121 } })), [], "BROK on 2026-12-12: 10.5 a wallet is a real runner");
  assert.deepEqual(suspectSelf(coin({ liqUsd: 0.25, mcapUsd: 3.7e9, vol: { h1: 0 } })), ["dust"], "QRL on 2026-12-08: an empty pool off the curve");
  assert.deepEqual(suspectSelf(coin({ liqUsd: null, mcapUsd: 1e6, vol: { h1: 0 } })), ["dust"], "unknown liquidity off the curve");
  assert.deepEqual(suspectSelf(coin({ source: "pump", complete: false, liqUsd: 0, mcapUsd: 4_000, vol: { h1: 0 } })), [], "a fresh curve coin has no SOL in it yet and is fine");
});

test("suspectSelf: top 10 holders over 40% and round-trip volume, each at its threshold", () => {
  assert.deepEqual(suspectSelf(coin({ top10Pct: 80.1 })), ["holders"], "one wallet held 80.1% of six trending coins on 2026-12-12");
  assert.deepEqual(suspectSelf(coin({ top10Pct: 40 })), [], "exactly 40% is allowed");
  assert.deepEqual(suspectSelf(coin({ top10Pct: null })), [], "not read yet never flags");
  assert.deepEqual(suspectSelf(coin({ _churn: 0.5 })), ["churn"]);
  assert.deepEqual(suspectSelf(coin({ _churn: 0.49 })), []);
  assert.deepEqual(suspectSelf(coin({ _churn: null })), []);
});

test("churnShare: wallets that buy and sell the same SOL over 6+ trades, as a share of volume; null under 100 SOL", () => {
  const bot = { buys: 40, sells: 40, bSol: 300, sSol: 297 }; // 1% apart
  const trader = { buys: 3, sells: 3, bSol: 50, sSol: 50 }; // even, but only 6 trades: counts
  const holder = { buys: 2, sells: 0, bSol: 100, sSol: 0 };
  const flipper = { buys: 5, sells: 5, bSol: 100, sSol: 120 }; // 17% profit is trading, not churning
  assert.equal(churnShare([bot, holder]), 597 / 697);
  assert.equal(churnShare([trader, holder, flipper]), 100 / 420);
  assert.equal(churnShare([{ buys: 1, sells: 5, bSol: 10, sSol: 10 }]), null, "10 SOL is too little to judge");
  assert.equal(churnShare([{ buys: 3, sells: 2, bSol: 100, sSol: 100 }]), 0, "5 trades is under the bar");
  assert.equal(churnShare(undefined), null);
});

test("tickerOwners: the unflagged coin with the most liquidity owns a ticker, case and $ ignored; flagged coins never own one", () => {
  const rows = [
    { mint: "real", symbol: "Poppy", liqUsd: 300_000, mcapUsd: 2_480_000, suspect: [] },
    { mint: "fake1", symbol: "POPPY", liqUsd: 900_000, mcapUsd: 9_000_000, suspect: ["seeded"] },
    { mint: "fake2", symbol: "$poppy", liqUsd: 8_000, mcapUsd: 60_000, suspect: [] },
    { mint: "thin", symbol: "poppy", liqUsd: 300, mcapUsd: 5e9, suspect: [] }, // a $300 pool priced to a $5B cap must not take the ticker
    { mint: "solo", symbol: "SOLO", liqUsd: 1, mcapUsd: 1, suspect: [] },
  ];
  const o = tickerOwners(rows);
  assert.equal(o.get("poppy"), "real");
  assert.equal(o.get("solo"), "solo");
});

test("lists hide flagged coins unless suspect=1; the coin page says why and names the original", async () => {
  const { ix } = await makeIndexer();
  const T = Math.floor(Date.now() / 1000) - 120;
  const mk = (n, liqSol, sym, sol = 1e9) => {
    const m = addr(n);
    ix.ensureCoin(m, "pump");
    ix.sql.exec("UPDATE coins SET symbol = ?, supply = 1e15 WHERE mint = ?", sym, m);
    ix.coins.delete(m);
    for (let i = 0; i < 30; i++) ix.addTrade({ sig: `t${n}-${i}`, slot: 1, t: T + i, mint: m, side: i % 3 ? "buy" : "sell", sol, tokens: 1e12, reserveSol: 30e9, reserveTokens: 1e15, liqSol, user: addr(200 + i), creator: null, source: "pump", pool: null });
    return m;
  };
  ix.solUsd = 100;
  const real = mk(1, 60e9, "BALL"), copy = mk(2, 50e9, "ball", 0.5e9), plain = mk(3, 50e9, "OTHER");
  ix.closeMinutes(T + 120);
  ix.recomputeSome(T + 120, 100);
  const shown = ix.list({ tab: "volume", window: "h1", limit: 50 }).coins.map((c) => c.mint);
  assert.ok(shown.includes(real) && shown.includes(plain), "real coins shown");
  assert.ok(!shown.includes(copy), "the smaller BALL is hidden as a copy");
  const all = ix.list({ tab: "volume", window: "h1", limit: 50, filters: { suspect: true } }).coins;
  assert.deepEqual(all.find((c) => c.mint === copy).suspect, ["copy"]);
  assert.equal(all.find((c) => c.mint === copy).copyOf, real);
  const page = ix.coin(copy);
  const flag = page.flags.find((f) => f.id === "copy");
  assert.equal(flag.level, "warn");
  assert.equal(flag.copyOf, real);
  assert.deepEqual(page.coin.suspect, ["copy"]);
  assert.deepEqual(ix.list({ mints: [copy] }).coins[0].suspect, ["copy"], "a watchlist shows the coin, marked");

  // a holder read over 40% hides the coin at once, is kept, and is not read again for 30 minutes
  ix.keepHolders(plain, 55.4, 0);
  assert.ok(!ix.list({ tab: "volume", window: "h1", limit: 50 }).coins.some((c) => c.mint === plain), "hidden once its holders are read");
  ix.coins.clear(); ix.sums = null;
  const s2 = ix.summary(plain);
  assert.equal(s2.top10Pct, 55.4, "stored, not only cached");
  assert.ok(s2._top10At > 0);
  assert.match(ix.coin(plain).flags.find((f) => f.id === "holders").text, /own 55% of the supply/);
});
