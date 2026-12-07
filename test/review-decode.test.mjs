// Review findings in src/decode.js. Each test fails on the reviewed code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emittedEvents, parseNotification, PUMPSWAP } from "../src/decode.js";
import { data, addr, WSOL } from "./review-helpers.mjs";

const T2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const HOOK = "Hook111111111111111111111111111111111111111";

test("review: a CPI'd program logging 'success' cannot pop frames and print as PumpSwap", () => {
  // A Token-2022 transfer hook runs inside PumpSwap's transfer CPI. msg!("success") is logged as
  // "Program log: success", which emittedEvents treats as a frame pop (p[1] === "success").
  const fake = data("BuyEvent", { ts: 1, baseOut: 1, poolBase: 1000, poolQuote: 1e9, quoteIn: 1e12, quoteInLp: 1e12, pool: addr(9), user: addr(8) });
  const logs = [
    `Program ${PUMPSWAP} invoke [1]`,
    `Program ${T2022} invoke [2]`,
    `Program ${HOOK} invoke [3]`,
    "Program log: success",
    "Program log: success",
    fake,
    `Program ${HOOK} success`,
    `Program ${T2022} success`,
    `Program ${PUMPSWAP} success`,
  ];
  const r = emittedEvents(logs);
  assert.equal(r.events.length, 0, "hook-printed BuyEvent was accepted as PumpSwap's");
  const p = parseNotification({ signature: "s", slot: 1, logs }, () => ({ baseMint: addr(5), quoteMint: WSOL, coinCreator: null }));
  assert.equal(p.trades.length, 0);
});
