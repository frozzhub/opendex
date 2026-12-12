// Profile validation and signature checks. Pure apart from crypto.subtle.
import { mayEdit, newer } from "./rules.js";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const MAP = new Map([...ALPHABET].map((c, i) => [c, BigInt(i)]));

export function b58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = "1" + out; }
  return out;
}

export function b58decode(str) {
  let n = 0n;
  for (const c of str) {
    const v = MAP.get(c);
    if (v === undefined) throw new Error("Invalid base58");
    n = n * 58n + v;
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of str) { if (c !== "1") break; bytes.unshift(0); }
  return new Uint8Array(bytes);
}

export const FIELD_KEYS = ["description", "website", "x", "telegram", "discord"];
const BANNER_MAX = 1024 * 1024;
const HOSTS = {
  website: null,
  x: ["x.com", "twitter.com"],
  telegram: ["t.me"],
  discord: ["discord.gg", "discord.com"],
};

function checkUrl(key, v) {
  let u;
  try { u = new URL(v); } catch { return `${key} is not a valid link`; }
  if (u.protocol !== "https:") return `${key} must be an https link`;
  if (u.username || u.password) return `${key} must not contain a username or password`;
  if (v.length > 200) return `${key} is too long (200 characters at most)`;
  const hosts = HOSTS[key];
  if (hosts && !hosts.includes(u.hostname.toLowerCase())) return `${key} must be a link on ${hosts.join(" or ")}`;
  return null;
}

export function validateFields(fields) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return { ok: false, error: "fields must be an object" };
  for (const k of Object.keys(fields)) if (!FIELD_KEYS.includes(k)) return { ok: false, error: `unknown field: ${k}` };
  const out = {};
  for (const k of FIELD_KEYS) {
    const v = fields[k] ?? "";
    if (typeof v !== "string") return { ok: false, error: `${k} must be text` };
    out[k] = v.trim();
  }
  const d = out.description;
  if ([...d].length > 500) return { ok: false, error: "description must be 500 characters or fewer" };
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(d)) return { ok: false, error: "description contains control characters" };
  if (/<[A-Za-z]/.test(d)) return { ok: false, error: "description must be plain text, no HTML" };
  for (const k of ["website", "x", "telegram", "discord"]) {
    if (!out[k]) continue;
    const e = checkUrl(k, out[k]);
    if (e) return { ok: false, error: e };
  }
  return { ok: true, fields: out };
}

export function validateBanner(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return { ok: false, error: "banner is empty" };
  if (bytes.length > BANNER_MAX) return { ok: false, error: "banner must be 1 MB or less" };
  const at = (o, s) => [...s].every((c, i) => bytes[o + i] === c.charCodeAt(0));
  let type = null;
  if (bytes[0] === 0x89 && at(1, "PNG") && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) type = "png";
  else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) type = "jpeg";
  else if (at(0, "RIFF") && at(8, "WEBP")) type = "webp";
  return type ? { ok: true, type } : { ok: false, error: "banner must be a png, jpeg or webp image" };
}

export async function sha256Hex(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function fieldsHash(fields) {
  return sha256Hex(JSON.stringify(Object.fromEntries(FIELD_KEYS.map((k) => [k, fields[k]]))));
}

export function profileMessage({ mint, signer, issued, fieldsHash, bannerHash }) {
  return `opendex profile v1\nmint: ${mint}\nsigner: ${signer}\nissued: ${issued}\nfields: ${fieldsHash}\nbanner: ${bannerHash ?? "none"}`;
}

function key32(s) {
  if (typeof s !== "string" || s.length < 32 || s.length > 44) return null;
  try { const b = b58decode(s); return b.length === 32 ? b : null; } catch { return null; }
}

function b64(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 !== 0) return null;
  try { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); } catch { return null; }
}

const bad = (error, status = 400) => ({ ok: false, status, error });

/** holding = the signer's { balance, supply } in raw units as BigInts, read on chain; omit for authorities-only. */
export async function verifyProfile(body, authorities, prevIssued, now, holding = { balance: 0n, supply: 0n }) {
  if (!body || typeof body !== "object") return bad("body must be a JSON object");
  const { mint, signer, issued, fields, banner, signature } = body;
  if (!key32(mint)) return bad("mint is not a valid address");
  const pub = key32(signer);
  if (!pub) return bad("signer is not a valid address");
  if (!Number.isSafeInteger(issued)) return bad("issued must be a whole number of unix seconds");
  const sig = b64(signature);
  if (!sig || sig.length !== 64) return bad("signature must be 64 bytes, base64");
  const f = validateFields(fields);
  if (!f.ok) return bad(f.error);
  let bannerBytes = null, bannerHash = null;
  if (banner !== undefined && banner !== null) {
    bannerBytes = b64(banner);
    if (!bannerBytes) return bad("banner must be base64");
    const v = validateBanner(bannerBytes);
    if (!v.ok) return bad(v.error);
    bannerHash = await sha256Hex(bannerBytes);
  }
  const message = profileMessage({ mint, signer, issued, fieldsHash: await fieldsHash(f.fields), bannerHash });
  let good = false;
  try {
    const k = await crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
    good = await crypto.subtle.verify({ name: "Ed25519" }, k, sig, new TextEncoder().encode(message));
  } catch { good = false; }
  if (!good) return bad("signature does not match this update");
  if (!mayEdit(signer, authorities, holding.balance, holding.supply)) return bad("this wallet is not an authority of this coin and holds less than 0.1% of its supply", 403);
  if (!newer(issued, prevIssued, now)) return bad("this update is stale, replayed or from the future; sign a fresh one", 403);
  return {
    ok: true,
    bannerBytes,
    profile: { mint, signer, issued, fields: f.fields, bannerSha256: bannerHash, message, signature },
  };
}
