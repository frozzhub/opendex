import { test } from "node:test";
import assert from "node:assert/strict";
import { b58encode, b58decode, validateFields, validateBanner, sha256Hex, fieldsHash, profileMessage, verifyProfile, FIELD_KEYS } from "../src/profile.js";
import { SHARED_AUTHORITIES } from "../src/rules.js";

const NOW = 1_800_000_000;
const enc = (s) => new TextEncoder().encode(s);
const b64 = (u) => Buffer.from(u).toString("base64");
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const FIELDS = { description: "hello", website: "https://example.com", x: "https://x.com/me", telegram: "https://t.me/me", discord: "https://discord.gg/abc" };

async function wallet() {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  return { priv: kp.privateKey, addr: b58encode(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))) };
}
const MINT = b58encode(new Uint8Array(32).fill(7));

async function sign(w, { fields = FIELDS, banner = null, issued = NOW, mint = MINT } = {}) {
  const f = validateFields(fields).fields;
  const message = profileMessage({ mint, signer: w.addr, issued, fieldsHash: await fieldsHash(f), bannerHash: banner ? await sha256Hex(banner) : null });
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, w.priv, enc(message)));
  return { mint, signer: w.addr, issued, fields, ...(banner ? { banner: b64(banner) } : {}), signature: b64(sig) };
}

test("good update, with and without banner", async () => {
  const w = await wallet();
  const r = await verifyProfile(await sign(w), [w.addr], 0, NOW);
  assert.equal(r.ok, true);
  assert.equal(r.bannerBytes, null);
  assert.equal(r.profile.bannerSha256, null);
  assert.equal(r.profile.signer, w.addr);
  assert.match(r.profile.message, /^opendex profile v1\nmint: /);
  const r2 = await verifyProfile(await sign(w, { banner: PNG }), [w.addr], 0, NOW);
  assert.equal(r2.ok, true);
  assert.deepEqual([...r2.bannerBytes], [...PNG]);
  assert.equal(r2.profile.bannerSha256, await sha256Hex(PNG));
});

test("empty fields are allowed and missing keys become empty strings", async () => {
  const w = await wallet();
  const r = await verifyProfile(await sign(w, { fields: { description: "  hi  " } }), [w.addr], 0, NOW);
  assert.equal(r.ok, true);
  assert.deepEqual(r.profile.fields, { description: "hi", website: "", x: "", telegram: "", discord: "" });
});

test("valid signature from a non-authority is 403", async () => {
  const w = await wallet(), other = await wallet();
  const r = await verifyProfile(await sign(w), [other.addr], 0, NOW);
  assert.equal(r.ok, false); assert.equal(r.status, 403);
});

test("a holder of 0.1% of supply can sign; one raw unit less can't; supply 0 never", async () => {
  const w = await wallet();
  const body = await sign(w);
  const at = (balance, supply) => verifyProfile(body, [], 0, NOW, { balance, supply });
  assert.equal((await at(10n ** 12n, 10n ** 15n)).ok, true);
  assert.equal((await at(10n ** 12n - 1n, 10n ** 15n)).status, 403);
  assert.equal((await at(5n, 0n)).status, 403);
  assert.equal((await verifyProfile(body, [], 0, NOW)).status, 403, "no holding passed: authorities only");
});

test("the shared pump authority can never edit", async () => {
  const w = await wallet();
  const shared = [...SHARED_AUTHORITIES][0];
  const r = await verifyProfile(await sign(w), [shared], 0, NOW);
  assert.equal(r.status, 403);
  // even if the shared key itself could sign, canEdit refuses it: simulate by listing the signer as shared
  SHARED_AUTHORITIES.add(w.addr);
  try {
    const r2 = await verifyProfile(await sign(w), [w.addr], 0, NOW);
    assert.equal(r2.status, 403);
  } finally { SHARED_AUTHORITIES.delete(w.addr); }
});

test("replay, stale and future updates are 403", async () => {
  const w = await wallet();
  const body = await sign(w);
  assert.equal((await verifyProfile(body, [w.addr], NOW, NOW)).status, 403); // same issued
  assert.equal((await verifyProfile(body, [w.addr], NOW + 1, NOW)).status, 403); // older than stored
  const old = await sign(w, { issued: NOW - 601 });
  assert.equal((await verifyProfile(old, [w.addr], 0, NOW)).status, 403);
  const fut = await sign(w, { issued: NOW + 61 });
  assert.equal((await verifyProfile(fut, [w.addr], 0, NOW)).status, 403);
  assert.equal((await verifyProfile(await sign(w, { issued: NOW + 60 }), [w.addr], 0, NOW)).ok, true);
});

test("tampered field, swapped banner, removed banner, changed mint all fail the signature", async () => {
  const w = await wallet();
  const a = await sign(w, { banner: PNG });
  const t = await verifyProfile({ ...a, fields: { ...FIELDS, description: "evil" } }, [w.addr], 0, NOW);
  assert.equal(t.status, 400); assert.match(t.error, /signature/);
  const PNG2 = Uint8Array.from([...PNG, 9]);
  assert.match((await verifyProfile({ ...a, banner: b64(PNG2) }, [w.addr], 0, NOW)).error, /signature/);
  const { banner, ...noBanner } = a;
  assert.match((await verifyProfile(noBanner, [w.addr], 0, NOW)).error, /signature/);
  assert.match((await verifyProfile({ ...a, mint: b58encode(new Uint8Array(32).fill(8)) }, [w.addr], 0, NOW)).error, /signature/);
  // banner added after signing without one
  const c = await sign(w);
  assert.match((await verifyProfile({ ...c, banner: b64(PNG) }, [w.addr], 0, NOW)).error, /signature/);
});

test("a signature from a different key fails even for a listed authority", async () => {
  const w = await wallet(), imp = await wallet();
  const body = await sign(imp);
  const r = await verifyProfile({ ...body, signer: w.addr }, [w.addr], 0, NOW);
  assert.equal(r.ok, false); assert.equal(r.status, 400);
});

test("bad shapes are 400", async () => {
  const w = await wallet();
  const g = await sign(w);
  const cases = [
    { ...g, mint: "0OIl" }, { ...g, mint: "abc" }, { ...g, signer: "not base58 !" },
    { ...g, signer: b58encode(new Uint8Array(31).fill(3)) },
    { ...g, issued: "1800000000" }, { ...g, issued: 1.5 }, { ...g, issued: NaN },
    { ...g, signature: b64(new Uint8Array(63)) }, { ...g, signature: "!!!" }, { ...g, signature: undefined },
    { ...g, banner: "***" }, { ...g, fields: null }, { ...g, fields: [] }, { ...g, fields: { ...FIELDS, extra: "x" } },
    null, "str",
  ];
  for (const c of cases) {
    const r = await verifyProfile(c, [w.addr], 0, NOW);
    assert.equal(r.ok, false, JSON.stringify(c)?.slice(0, 60));
    assert.equal(r.status, 400);
  }
  assert.equal(b58decode(b58encode(new Uint8Array([0, 0, 5]))).length, 3);
});

test("each bad URL kind is refused", () => {
  const bad = {
    website: ["http://example.com", "javascript:alert(1)", "data:text/html,hi", "https://user:pw@example.com", "example.com", "ftp://example.com"],
    x: ["https://example.com/me", "https://evil.com/x.com/me", "https://x.com.evil.com/me", "http://x.com/me", "https://user@x.com/me"],
    telegram: ["https://t.me.evil.com/a", "https://telegram.org/a"],
    discord: ["https://discord.evil.com/a", "https://discord.gg@evil.com/a", "javascript:discord.gg"],
  };
  for (const [k, list] of Object.entries(bad)) for (const v of list) {
    const r = validateFields({ [k]: v });
    assert.equal(r.ok, false, `${k}: ${v}`);
    assert.match(r.error, new RegExp(k));
  }
  assert.equal(validateFields({ x: "https://twitter.com/me", discord: "https://discord.com/invite/a" }).ok, true);
});

test("description rules", () => {
  assert.equal(validateFields({ description: "a".repeat(500) }).ok, true);
  assert.equal(validateFields({ description: "a".repeat(501) }).ok, false);
  assert.equal(validateFields({ description: "line1\nline2" }).ok, true);
  assert.equal(validateFields({ description: "a < b and 3<4" }).ok, true);
  for (const d of ["<script>x</script>", "hi <b>bold</b>", "<img src=x>", "a\u0000b", "a\u001bb", "a\u0085b"]) assert.equal(validateFields({ description: d }).ok, false, JSON.stringify(d));
  assert.equal(validateFields({ description: 5 }).ok, false);
});

test("banner checks: magic bytes and size", () => {
  assert.deepEqual(validateBanner(PNG), { ok: true, type: "png" });
  assert.equal(validateBanner(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0])).type, "jpeg");
  assert.equal(validateBanner(Uint8Array.from([...enc("RIFF"), 0, 0, 0, 0, ...enc("WEBP")])).type, "webp");
  assert.equal(validateBanner(enc("GIF89a....")).ok, false);
  assert.equal(validateBanner(enc("<svg></svg>")).ok, false);
  assert.equal(validateBanner(new Uint8Array(0)).ok, false);
  const big = new Uint8Array(1024 * 1024 + 1); big.set(PNG);
  assert.match(validateBanner(big).error, /1 MB/);
  const edge = new Uint8Array(1024 * 1024); edge.set(PNG);
  assert.equal(validateBanner(edge).ok, true);
});

test("sha256Hex known vector and fieldsHash key order", async () => {
  assert.equal(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(await sha256Hex(enc("abc")), await sha256Hex("abc"));
  const shuffled = { discord: "d", telegram: "t", x: "x", website: "w", description: "e" };
  assert.equal(await fieldsHash(shuffled), await sha256Hex('{"description":"e","website":"w","x":"x","telegram":"t","discord":"d"}'));
  assert.deepEqual(FIELD_KEYS, ["description", "website", "x", "telegram", "discord"]);
});

test("message text snapshot", () => {
  assert.equal(
    profileMessage({ mint: "MINT", signer: "SIGNER", issued: 1796623055, fieldsHash: "ab12", bannerHash: null }),
    "opendex profile v1\nmint: MINT\nsigner: SIGNER\nissued: 1796623055\nfields: ab12\nbanner: none",
  );
  assert.equal(
    profileMessage({ mint: "MINT", signer: "SIGNER", issued: 1796623055, fieldsHash: "ab12", bannerHash: "cd34" }),
    "opendex profile v1\nmint: MINT\nsigner: SIGNER\nissued: 1796623055\nfields: ab12\nbanner: cd34",
  );
});
