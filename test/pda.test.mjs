import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bondingCurve } from "../src/pda.js";

test("bondingCurve matches the curve in real CreateEvents", async () => {
  const s = JSON.parse(readFileSync(new URL("./fixtures/stream.json", import.meta.url), "utf8"));
  const { parseNotification } = await import("../src/decode.js");
  const creates = (Array.isArray(s) ? s : s.notifications || []).flatMap((n) => parseNotification(n, () => null).creates).slice(0, 50);
  assert.ok(creates.length, "fixture has CreateEvents");
  for (const c of creates) assert.equal(await bondingCurve(c.mint), c.curve);
});
