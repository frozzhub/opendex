import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assetsBatch, poolAccounts, uriImage, solUsd, PUMP_AMM } from "../src/chain.js";

const fx = JSON.parse(readFileSync(new URL("./fixtures/pool-account.json", import.meta.url), "utf8"));
const env = { SOLANA_RPC_URL: "https://rpc.test/?k=1" };
const realFetch = globalThis.fetch;
const jsonRes = (o) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });
let calls;
function stub(fn) { calls = []; globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null }); return fn(url, init, calls.length); }; }
test.afterEach(() => { globalThis.fetch = realFetch; });

test("assetsBatch maps DAS fields, skips nulls, splits at 1000", async () => {
  stub((u, i, n) => jsonRes({ result: n === 1
    ? [{ id: "M1", content: { json_uri: "https://u", metadata: { name: "N", symbol: "S" }, links: { image: "https://i" } }, token_info: { decimals: 6, supply: 123, mint_authority: "MA", freeze_authority: "FA" }, authorities: [{ address: "UA", scopes: ["full"] }], mutable: true }, null]
    : [] }));
  const mints = Array.from({ length: 1001 }, (_, i) => "M" + i);
  mints[0] = "M1";
  const m = await assetsBatch(env, mints);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.method, "getAssetBatch");
  assert.equal(calls[0].body.params.ids.length, 1000);
  assert.equal(calls[1].body.params.ids.length, 1);
  assert.deepEqual(m.get("M1"), { name: "N", symbol: "S", image: "https://i", uri: "https://u", decimals: 6, supply: 123, updateAuthority: "UA", mintAuthority: "MA", freezeAuthority: "FA", mutable: true });
  assert.equal(m.size, 1);
});

test("assetsBatch: asset with no authorities gives null update authority", async () => {
  stub(() => jsonRes({ result: [{ id: "A", content: { metadata: {} }, token_info: {}, authorities: [], mutable: false }] }));
  const a = (await assetsBatch(env, ["A"])).get("A");
  assert.equal(a.updateAuthority, null);
  assert.equal(a.mintAuthority, null);
  assert.equal(a.mutable, false);
});

test("rpc error field throws", async () => {
  stub(() => jsonRes({ error: { message: "boom" } }));
  await assert.rejects(assetsBatch(env, ["A"]), /boom/);
});

test("poolAccounts decodes a captured real pool and skips foreign owners", async () => {
  stub((u, i) => jsonRes({ result: { value: [{ owner: PUMP_AMM, data: [fx.data, "base64"] }, { owner: "Other11111111111111111111111111111111111111", data: [fx.data, "base64"] }, null] } }));
  const m = await poolAccounts(env, ["P1", "P2", "P3"]);
  assert.deepEqual(m.get("P1"), fx.expect);
  assert.ok(fx.expect.baseMint.endsWith("pump"));
  assert.equal(m.size, 1);
  assert.deepEqual(calls[0].body.params[1], { encoding: "base64" });
});

test("poolAccounts skips a bad discriminator and batches 150 pools into 2 calls", async () => {
  const bad = Buffer.from(fx.data, "base64"); bad[0] ^= 1;
  stub((u, i, n) => jsonRes({ result: { value: Array.from({ length: n === 1 ? 100 : 50 }, () => ({ owner: PUMP_AMM, data: [bad.toString("base64"), "base64"] })) } }));
  const m = await poolAccounts(env, Array.from({ length: 150 }, (_, i) => "P" + i));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.params[0].length, 100);
  assert.equal(m.size, 0);
});

test("solUsd returns a number or throws", async () => {
  stub(() => jsonRes({ So11111111111111111111111111111111111111112: { usdPrice: 61.5 } }));
  assert.equal(await solUsd(), 61.5);
  stub(() => jsonRes({}));
  await assert.rejects(solUsd());
});

test("uriImage returns the image, refuses non-http, oversize and junk, never throws", async () => {
  stub(() => jsonRes({ image: "https://img/x.png" }));
  assert.equal(await uriImage("https://ipfs.io/ipfs/abc"), "https://img/x.png");
  for (const u of ["ftp://x/y", "javascript:alert(1)", "data:text/plain,hi", "not a url"]) assert.equal(await uriImage(u), null);
  assert.equal(calls.length, 1);
  stub(() => new Response(JSON.stringify({ image: "x", pad: "a".repeat(70_000) })));
  assert.equal(await uriImage("https://a/b"), null);
  stub(() => new Response("not json"));
  assert.equal(await uriImage("https://a/b"), null);
  stub(() => { throw new Error("net"); });
  assert.equal(await uriImage("https://a/b"), null);
  stub(() => jsonRes({ image: 5 }));
  assert.equal(await uriImage("https://a/b"), null);
});
