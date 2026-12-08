// The fake-coin filter: seeded pools, dust churn, wash trading and ticker copies are hidden from lists unless asked for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { suspectSelf, tickerOwners } from "../src/rules.js";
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
  assert.deepEqual(suspectSelf(coin({ txns: { h1: { buys: 150, sells: 100 } }, makers: { h1: 1 } })), [], "under 300 trades never flags");
  assert.deepEqual(suspectSelf(coin({ liqUsd: 0.25, mcapUsd: 3.7e9, vol: { h1: 0 } })), ["dust"], "QRL on 2026-12-08: an empty pool off the curve");
  assert.deepEqual(suspectSelf(coin({ liqUsd: null, mcapUsd: 1e6, vol: { h1: 0 } })), ["dust"], "unknown liquidity off the curve");
  assert.deepEqual(suspectSelf(coin({ source: "pump", complete: false, liqUsd: 0, mcapUsd: 4_000, vol: { h1: 0 } })), [], "a fresh curve coin has no SOL in it yet and is fine");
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
});
