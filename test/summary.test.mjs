// Change % needs a true starting price: a coin first seen mid-life shows null for windows we didn't watch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeIndexer, addr } from "./review-helpers.mjs";

const MINT = addr(21);
const trade = (t, sol) => ({ sig: "s" + t, slot: 1, t, mint: MINT, side: "buy", sol, tokens: 1e12, reserveSol: 30e9, reserveTokens: 1e15, liqSol: 30e9, user: addr(80), creator: null, source: "pump", pool: null });

test("a coin first seen mid-life has no 24h change; a coin launched in the window has one", async () => {
  const { ix, ctx } = await makeIndexer();
  const T0 = Math.floor(Date.now() / 1000 / 60) * 60 - 1800;
  ix.addTrade(trade(T0, 1e9));
  ix.addTrade(trade(T0 + 600, 2e9));
  ix.closeMinutes(T0 + 700);
  ix.recomputeSome(T0 + 700, 10);
  let s = ix.summary(MINT, T0 + 700);
  assert.equal(s.change.h24, null, "unknown start price shown as a change");
  assert.equal(s.createdAt, null);
  assert.ok(Math.abs(s.change.m5 - 100) < 1e-6, "a candle before the 5m window is a true start: +100%, got " + s.change.m5);
  ctx.storage.sql.exec("UPDATE coins SET created_at = ? WHERE mint = ?", T0 - 10, MINT);
  ix.coins.delete(MINT);
  s = ix.summary(MINT, T0 + 700);
  assert.ok(Math.abs(s.change.h24 - 100) < 1e-6, "since-launch change should be +100%, got " + s.change.h24);
});
