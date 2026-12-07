// The image proxy serves raster formats only, so nothing script-capable is ever served from our origin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, n) => (s === "cloudflare:workers" ? { url: "data:text/javascript,export class DurableObject{}", shortCircuit: true } : n(s, c)) });
const { sniff } = await import("../src/index.js");
const b = (...x) => new Uint8Array([...x, ...new Array(16).fill(0)]);

test("sniff passes png, jpeg, gif, webp and refuses svg, html and junk", () => {
  assert.equal(sniff(b(0x89, 0x50, 0x4e, 0x47)), "image/png");
  assert.equal(sniff(b(0xff, 0xd8, 0xff)), "image/jpeg");
  assert.equal(sniff(b(0x47, 0x49, 0x46)), "image/gif");
  assert.equal(sniff(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), "image/webp");
  for (const s of ["<svg onload=alert(1)>", "<!doctype html><script>", "RIFF....WAVE"]) assert.equal(sniff(new TextEncoder().encode(s)), null, s);
});

test("image sources: pump thumbnail first, IPFS through pump's gateway, then the original", async () => {
  const { imageSources } = await import("../src/index.js");
  const cid = "bafybeih2rjt4vr5rqkg6eprdcxf3mwywiz6qjk7seytuamecbsrshxtnke";
  assert.deepEqual(imageSources("CuPVknu8px81i9hDNRHtcSrHkfLDUJuurjx8tZcqpump", `https://ipfs.io/ipfs/${cid}`), [
    "https://images.pump.fun/coin-image/CuPVknu8px81i9hDNRHtcSrHkfLDUJuurjx8tZcqpump?variant=86x86",
    `https://pump.mypinata.cloud/ipfs/${cid}`,
    `https://ipfs.io/ipfs/${cid}`,
  ]);
  assert.deepEqual(imageSources("So11111111111111111111111111111111111111112", "https://example.com/a.png"), ["https://example.com/a.png"]);
  assert.deepEqual(imageSources("So11111111111111111111111111111111111111112", "http://example.com/a.png"), []);
  assert.deepEqual(imageSources("So11111111111111111111111111111111111111112", null), []);
});
