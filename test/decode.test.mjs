import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PUMP, PUMPSWAP, WSOL, DISC, emittedEvents, decodeEvent, parseNotification } from "../src/decode.js";
import { priceSol } from "../src/agg.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/stream.json", import.meta.url)));
// Fake pool info: every pool is SOL-quoted, base mint derived from the pool address.
const info = (p) => ({ baseMint: "B" + p, quoteMint: WSOL, coinCreator: null });
const allEvents = () => fixture.flatMap((n) => emittedEvents(n.logs).events);
const fakeProgram = "Fake1111111111111111111111111111111111111111";

test("discriminators match sha256(event:Name)", () => {
  for (const [hex, [name]] of Object.entries(DISC)) {
    assert.equal(createHash("sha256").update("event:" + name).digest("hex").slice(0, 16), hex, name);
  }
});

test("fixture: every notification decodes, 300+ trades, sane fields", () => {
  let trades = [];
  for (const n of fixture) {
    const r = parseNotification(n, info);
    trades = trades.concat(r.trades);
  }
  assert.ok(trades.length >= 300, "trades " + trades.length);
  for (const t of trades) {
    assert.ok(t.mint && t.side && t.sol > 0 && t.tokens > 0, JSON.stringify(t));
    assert.ok(t.reserveSol > 0 && t.reserveTokens > 0, "reserves " + JSON.stringify(t));
    if (t.source === "pump") assert.ok(t.mint.endsWith("pump") || (t.mint.length >= 32 && t.mint.length <= 44), t.mint);
  }
});

test("fixture: pump events consume the exact length, AMM trail at most 8 bytes", () => {
  const seen = new Set();
  for (const e of allEvents()) {
    const d = decodeEvent(e.name, e.bytes);
    seen.add(e.name);
    if (e.program === PUMP) assert.equal(d.trailing, 0, e.name);
    else assert.ok(d.trailing <= 8, e.name + " " + d.trailing);
    assert.ok(!d.unsafe || e.name.endsWith("Event"));
  }
  for (const n of ["TradeEvent", "CreateEvent", "BuyEvent", "SellEvent"]) assert.ok(seen.has(n), n);
});

test("fixture: creates are decoded and truncation is counted", () => {
  const creates = fixture.flatMap((n) => parseNotification(n, info).creates);
  assert.ok(creates.length >= 3);
  for (const c of creates) assert.ok(c.name && c.symbol && c.mint && c.curve && c.creator && c.t > 1.7e9, JSON.stringify(c));
  assert.ok(fixture.some((n) => parseNotification(n, info).counts.truncated === 1));
});

test("pump reserve price is within 5% of the effective trade price", () => {
  const pump = fixture.flatMap((n) => parseNotification(n, info).trades).filter((t) => t.source === "pump" && t.sol > 1e7 && t.sol * 200 < t.reserveSol && t.reserveSol - t.liqSol === 30e9) // small trades on standard curves (virtual - real SOL = 30; other curves drift 10-25%, see report);
  assert.ok(pump.length >= 5);
  for (const t of pump.slice(0, 5)) {
    const eff = t.sol / 1e9 / (t.tokens / 1e6);
    const p = priceSol(t, 6);
    assert.ok(Math.abs(p / eff - 1) < 0.05, `${p} vs ${eff}`);
  }
});

test("pumpswap trades carry post-trade reserves", () => {
  // consecutive trades on one pool: the next trade's post reserves equal this one's post reserves moved by the next trade
  const by = {};
  for (const t of fixture.flatMap((n) => parseNotification(n, info).trades)) if (t.source === "pumpswap") (by[t.pool] ??= []).push(t);
  let checked = 0;
  for (const arr of Object.values(by)) for (let i = 0; i + 1 < arr.length; i++) {
    const [a, b] = [arr[i], arr[i + 1]];
    const expect = b.side === "buy" ? a.reserveTokens - b.tokens : a.reserveTokens + b.tokens;
    if (b.reserveTokens === expect) checked++;
  }
  assert.ok(checked >= 100, "checked " + checked);
});

const sample = (name) => fixture.find((n) => emittedEvents(n.logs).events.some((e) => e.name === name));
const dataLine = (n, name) => n.logs.find((l) => l.startsWith("Program data: ") && emittedEvents(["Program " + (name === "TradeEvent" ? PUMP : PUMPSWAP) + " invoke [1]", l]).events.length);

test("hostile: a fake program printing a real TradeEvent is ignored and counted", () => {
  const line = dataLine(sample("TradeEvent"), "TradeEvent");
  const logs = [`Program ${fakeProgram} invoke [1]`, line, `Program ${fakeProgram} success`];
  const r = parseNotification({ signature: "s", slot: 1, logs });
  assert.equal(r.trades.length, 0);
  assert.equal(r.counts.spoofed, 1);
});

test("hostile: a pump event printed after pump's success, outer program on the stack, is ignored", () => {
  const line = dataLine(sample("TradeEvent"), "TradeEvent");
  const logs = [`Program ${fakeProgram} invoke [1]`, `Program ${PUMP} invoke [2]`, `Program ${PUMP} success`, line, `Program ${fakeProgram} success`];
  const r = parseNotification({ signature: "s", slot: 1, logs });
  assert.equal(r.trades.length, 0);
  assert.equal(r.counts.spoofed, 1);
});

test("nested invoke: pump inside Jupiter is accepted, a failed inner call pops", () => {
  const line = dataLine(sample("TradeEvent"), "TradeEvent");
  const J = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
  const ok = parseNotification({ signature: "s", slot: 1, logs: [`Program ${J} invoke [1]`, `Program ${PUMP} invoke [2]`, line, `Program ${PUMP} success`, `Program ${J} success`] });
  assert.equal(ok.trades.length, 1);
  assert.equal(ok.counts.spoofed, 0);
  const failed = emittedEvents([`Program ${J} invoke [1]`, `Program ${PUMP} invoke [2]`, `Program ${PUMP} failed: custom program error: 0x1`, line]);
  assert.equal(failed.events.length, 0);
  assert.equal(failed.spoofed, 1);
});

test("unknown pool: trade is left out and the pool listed; a CreatePoolEvent in the same notification resolves it", () => {
  const n = sample("BuyEvent");
  const r = parseNotification(n, () => undefined);
  assert.ok(r.unknownPools.length >= 1);
  assert.ok(r.trades.every((t) => t.source !== "pumpswap"));
  const r2 = parseNotification(n, info);
  assert.ok(r2.trades.some((t) => t.source === "pumpswap"));
  assert.deepEqual(r2.unknownPools, []);
});

test("non-SOL quote or WSOL on both sides is skipped and counted", () => {
  const n = sample("SellEvent");
  const usdc = parseNotification(n, (p) => ({ baseMint: "B", quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }));
  assert.ok(usdc.counts.nonSolQuote >= 1 && usdc.trades.every((t) => t.source !== "pumpswap"));
  const wsol = parseNotification(n, (p) => ({ baseMint: WSOL, quoteMint: WSOL }));
  assert.ok(wsol.counts.nonSolQuote >= 1);
});

test("u64 above MAX_SAFE_INTEGER is flagged", () => {
  const e = allEvents().find((x) => x.name === "BuyEvent");
  const b = new Uint8Array(e.bytes);
  new DataView(b.buffer).setBigUint64(8 + 8 * 5, 2n ** 60n, true); // poolBase
  assert.equal(decodeEvent("BuyEvent", b).unsafe, true);
  assert.equal(decodeEvent("BuyEvent", e.bytes).unsafe, undefined);
});

test("PumpSwap pools with SOL as base are read the right way round", async () => {
  const { readFileSync } = await import("node:fs");
  const pools = JSON.parse(readFileSync(new URL("./fixtures/pools.json", import.meta.url)));
  const fx = JSON.parse(readFileSync(new URL("./fixtures/stream.json", import.meta.url)));
  let inverted = 0, close = 0, non = 0;
  for (const n of fx) {
    const o = parseNotification(n, (p) => pools[p]);
    non += o.counts.nonSolQuote;
    for (const t of o.trades) {
      if (t.source !== "pumpswap" || pools[t.pool].baseMint !== WSOL) continue;
      inverted++;
      assert.equal(t.mint, pools[t.pool].quoteMint);
      assert.ok(t.sol > 0 && t.tokens > 0 && t.reserveSol > 0 && t.reserveTokens > 0);
      const fill = t.sol / t.tokens, spot = t.reserveSol / t.reserveTokens;
      if (Math.abs(fill / spot - 1) < 0.1) close++;
    }
  }
  assert.ok(inverted >= 100, `inverted trades ${inverted}`);
  assert.ok(close / inverted > 0.9, `fill within 10% of post-trade spot for ${close}/${inverted}`);
  assert.ok(non <= 20, `still skipped ${non}`);
});
