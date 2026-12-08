// The creator's description and links: only https links on the expected hosts survive, text is capped and cleaned.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, n) => (s === "cloudflare:workers" ? { url: "data:text/javascript,export class DurableObject{}", shortCircuit: true } : n(s, c)) });
const { cleanMeta } = await import("../src/index.js");

test("cleanMeta keeps https links on the right hosts and drops the rest", () => {
  const m = cleanMeta({ description: "Satoshi never left.\u0000", twitter: "https://x.com/satinu", telegram: "t.me/satinu", website: "https://satinu.xyz" });
  assert.equal(m.description, "Satoshi never left.");
  assert.deepEqual(m.links.map((l) => l.url), ["https://x.com/satinu", "https://t.me/satinu", "https://satinu.xyz/"]);
  assert.deepEqual(cleanMeta({ twitter: "javascript:alert(1)", telegram: "https://evil.com/x", website: "http://plain.com" }).links, []);
  assert.deepEqual(cleanMeta({ twitter: "@satinu" }).links, [{ kind: "twitter", url: "https://x.com/satinu" }]);
  assert.deepEqual(cleanMeta({ website: "https://user:pw@site.com" }).links, []);
  assert.deepEqual(cleanMeta(null), { description: "", links: [] });
  assert.equal(cleanMeta({ description: "x".repeat(900) }).description.length, 600);
});
