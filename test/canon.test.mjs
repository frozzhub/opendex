// A graduated pump coin is priced only from the pool pump.fun migrated it into, never a fake pool someone made first.
// Also: curve progress uses the coin's own starting token reserves (pump.fun curves are no longer all the same size).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeIndexer, addr } from "./review-helpers.mjs";
const { canonicalPool } = await import("../src/pda.js");

test("canonical pool matches the live main pool of three graduated coins (preview, 2026-12-07)", () => {
  assert.equal(canonicalPool("q9zVp4Rcq9ErxxRUGXrJ23dzWgD3TuhB9m4iiWEpump"), "5t8Gd5d1Ld12RR7xfcS4rfWrt7p4GRNnUXFGEDMtnDf1");
  assert.equal(canonicalPool("71kobFx85UFsvyHpMBAP8zz3DCTDYZs8Sr8Fkc9Vpump"), "9MMEuEoKTZCL3ivaRiTrztVHcUN6k8EFUXbSvzazZoQh");
  assert.equal(canonicalPool("GyTkD8cFCExDbuBRnnfMPHwumFRv2nCmFmYCQSCppump"), "4rXYZ8mqLXcHaKZqDaVscMWvXKq6vmPcG9meU5KznpBh");
});

const MINT = "q9zVp4Rcq9ErxxRUGXrJ23dzWgD3TuhB9m4iiWEpump", CANON = "5t8Gd5d1Ld12RR7xfcS4rfWrt7p4GRNnUXFGEDMtnDf1", FAKE = addr(77);
const swap = (t, pool, sol, liq) => ({ sig: "s" + t + pool, slot: 1, t, mint: MINT, side: "buy", sol, tokens: 1e12, reserveSol: liq, reserveTokens: 1e15, liqSol: liq, user: addr(80), creator: null, source: "pumpswap", pool });

test("a graduated pump coin ignores a fake pool even when it trades first, and takes the canonical one at once", async () => {
  const { ix } = await makeIndexer();
  const T = Math.floor(Date.now() / 1000) - 120;
  ix.ensureCoin(MINT, "pump");
  ix.coins.get(MINT).complete = 1;
  ix.addTrade(swap(T, FAKE, 1e6, 0.02e9)); // dust pool, 0.02 SOL
  assert.equal(ix.coins.get(MINT).pool ?? null, null, "fake pool became main");
  ix.addTrade(swap(T + 1, CANON, 1e9, 80e9));
  assert.equal(ix.coins.get(MINT).pool, CANON);
  ix.addTrade(swap(T + 2, FAKE, 1e12, 1e12)); // even a huge side pool never takes over
  assert.equal(ix.coins.get(MINT).pool, CANON);
});

test("a pump-mint coin first seen on PumpSwap switches to the canonical pool from a fake one", async () => {
  const { ix } = await makeIndexer();
  const T = Math.floor(Date.now() / 1000) - 120;
  ix.addTrade(swap(T, FAKE, 1e6, 0.02e9));
  assert.equal(ix.coins.get(MINT).pool, FAKE, "with nothing better seen, the only pool is used");
  ix.addTrade(swap(T + 1, CANON, 1e9, 0.01e9)); // canonical wins even with less SOL
  assert.equal(ix.coins.get(MINT).pool, CANON);
  ix.addTrade(swap(T + 2, FAKE, 1e9, 500e9));
  assert.equal(ix.coins.get(MINT).pool, CANON);
});

test("curve progress uses the coin's own starting token reserves when its CreateEvent was seen", async () => {
  const { ix, ctx } = await makeIndexer();
  const M = addr(31), T = Math.floor(Date.now() / 1000) - 60;
  ix.ensureCoin(M, "pump");
  ctx.storage.sql.exec("UPDATE coins SET init_rtok = ? WHERE mint = ?", 400_000_000e6, M);
  ix.coins.delete(M);
  ix.addTrade({ sig: "c1", slot: 1, t: T, mint: M, side: "buy", sol: 1e9, tokens: 1e12, reserveSol: 30e9, reserveTokens: 1e15, liqSol: 1e9, rTok: 100_000_000e6, user: addr(80), creator: null, source: "pump", pool: null });
  assert.ok(Math.abs(ix.summary(M, T).curvePct - 75) < 1e-9, "got " + ix.summary(M, T).curvePct);
});

test("one-time fix drops a graduated pump coin stuck on a fake pool, keeps one on its canonical pool", async () => {
  const { ix, ctx } = await makeIndexer();
  const T = Math.floor(Date.now() / 1000) - 120;
  ix.addTrade(swap(T, FAKE, 1e6, 0.02e9)); // q9zV... first seen on a fake pool
  const OK = "71kobFx85UFsvyHpMBAP8zz3DCTDYZs8Sr8Fkc9Vpump";
  ix.addTrade({ ...swap(T, "9MMEuEoKTZCL3ivaRiTrztVHcUN6k8EFUXbSvzazZoQh", 1e9, 80e9), mint: OK });
  ix.closeMinutes(T + 120);
  ix.canonFix();
  const row = (m) => ctx.storage.sql.exec("SELECT pool FROM coins WHERE mint = ?", m).toArray()[0];
  assert.equal(row(MINT).pool, null);
  assert.equal(ix.live.has(MINT), false);
  assert.equal(ctx.storage.sql.exec("SELECT count(*) n FROM candles WHERE mint = ?", MINT).toArray()[0].n, 0);
  assert.equal(row(OK).pool, "9MMEuEoKTZCL3ivaRiTrztVHcUN6k8EFUXbSvzazZoQh");
  assert.equal(ix.live.has(OK), true);
  assert.equal(ix.kv("canonFix1"), "1");
});
