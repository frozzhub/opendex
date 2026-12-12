// opendex Worker: /api/* goes to the one Indexer Durable Object; everything else is static from public/.
export { Indexer } from "./indexer.js";
import { metaJson, cleanMeta } from "./chain.js";
import { parseFilters } from "../public/js/filterspec.js";
export { cleanMeta };

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_BODY = 1_500_000; // 1 MB banner as base64 plus fields

const json = (v, status = 200, maxAge = 2) =>
  new Response(JSON.stringify(v), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "cache-control": status === 200 ? `public, max-age=${maxAge}` : "no-store" },
  });
const err = (status, error) => json({ error }, status);
const indexer = (env) => env.INDEXER.get(env.INDEXER.idFromName("main"));

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      return await api(req, env, url);
    } catch (e) {
      console.error("api", url.pathname, e.stack || e);
      return err(500, "Something went wrong on our side. Try again in a moment.");
    }
  },
  async scheduled(_e, env) {
    await indexer(env).poke();
  },
};

async function api(req, env, url) {
  const ix = indexer(env);
  const p = url.pathname.split("/").filter(Boolean).slice(1); // after "api"
  const q = url.searchParams;
  if (req.method === "OPTIONS") return new Response(null, { headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" } });

  if (req.method === "POST" && p[0] === "profile" && p.length === 1) {
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    if (env.RL && !(await env.RL.limit({ key: `profile:${ip}` })).success) return err(429, "Too many tries. Wait a minute.");
    const len = Number(req.headers.get("content-length"));
    if (!len) return err(411, "Send the request with a Content-Length.");
    if (len > MAX_BODY) return err(413, "That's too big. The banner must be 1 MB or less.");
    const text = await req.text();
    if (text.length > MAX_BODY) return err(413, "That's too big. The banner must be 1 MB or less.");
    let body;
    try { body = JSON.parse(text); } catch { return err(400, "The request wasn't valid JSON."); }
    const r = await ix.saveProfile(body);
    return r.status === 200 ? json(r.profile, 200, 0) : err(r.status, r.error);
  }
  if (req.method !== "GET") return err(405, "Method not allowed.");

  const mint = p[1];
  if (p.length >= 2 && ["coin", "candles", "trades", "traders", "holders", "profile", "image", "meta", "signer"].includes(p[0]) && !MINT.test(mint)) return err(400, "That isn't a Solana address.");
  switch (p[0]) {
    case "health": return json(await ix.health(), 200, 1);
    case "coins": {
      const mintsParam = q.get("mints");
      if (mintsParam) {
        const mints = mintsParam.split(",").map((m) => m.trim()).filter(Boolean);
        if (mints.length > 50) return err(400, "Send 50 addresses or fewer.");
        if (!mints.length || !mints.every((m) => MINT.test(m))) return err(400, "mints must be comma-separated Solana addresses.");
        return json(await ix.list({ mints }));
      }
      const tab = ["trending", "new", "volume", "gainers", "graduating", "graduated"].includes(q.get("tab")) ? q.get("tab") : "trending";
      const window = ["m5", "h1", "h6", "h24"].includes(q.get("window")) ? q.get("window") : "h24";
      const limit = Math.min(100, Math.max(1, Number(q.get("limit")) || 50));
      const offset = Math.min(5000, Math.max(0, Number(q.get("offset")) || 0));
      return json(await ix.list({ tab, window, limit, offset, filters: filters(q) }));
    }
    case "search": {
      const ip = req.headers.get("cf-connecting-ip") || "unknown";
      if (env.RL && !(await env.RL.limit({ key: `search:${ip}` })).success) return err(429, "Too many searches. Wait a minute.");
      return json(await ix.search(q.get("q")), 200, 5);
    }
    case "coin": { const r = await ix.coin(mint); return r ? json(r) : err(404, "We haven't seen this coin trade yet."); }
    case "candles": return json(await ix.candles(mint, q.get("res") || "1m", q.get("from")), 200, 5);
    case "trades": {
      const maker = q.get("maker");
      if (maker && !MINT.test(maker)) return err(400, "maker must be a Solana address.");
      return json(await ix.trades(mint, maker || null), 200, 2);
    }
    case "traders": { const r = await ix.traders(mint); return r ? json(r, 200, 5) : err(404, "We haven't seen this coin trade yet."); }
    case "holders": {
      const ip = req.headers.get("cf-connecting-ip") || "unknown";
      if (env.RL && !(await env.RL.limit({ key: `holders:${ip}` })).success) return err(429, "Too many tries. Wait a minute.");
      if (!holderOk(ip)) return err(429, "Too many tries. Wait a minute.");
      const r = await ix.holders(mint);
      return r.error ? err(r.status, r.error) : json(r, 200, 60);
    }
    case "profile": {
      if (p[2] === "banner") {
        const b = await ix.banner(mint);
        if (!b) return err(404, "No banner.");
        const type = b[0] === 0x89 ? "image/png" : b[0] === 0xff ? "image/jpeg" : "image/webp";
        return new Response(b, { headers: { "content-type": type, "cache-control": "public, max-age=60", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" } });
      }
      const r = await ix.profile(mint);
      return r ? json(r, 200, 10) : err(404, "No profile yet.");
    }
    case "image": return image(mint, await ix.imageUrl(mint));
    case "meta": { const uri = await ix.metaUri(mint); return json(cleanMeta(uri ? await metaJson(uri) : null), 200, 3600); }
    case "signer": {
      const w = q.get("wallet") || "";
      if (!MINT.test(w)) return err(400, "wallet must be a Solana address.");
      if (env.RL && !(await env.RL.limit({ key: `signer:${req.headers.get("cf-connecting-ip") || "?"}` })).success) return err(429, "Too many tries. Wait a minute.");
      try { const r = await ix.signer(mint, w); return r ? json(r, 200, 0) : err(404, "We haven't seen this coin trade yet."); }
      catch { return err(502, "We couldn't read this wallet's balance just now. Try again in a minute."); }
    }
    case "profiles.json": return json(await ix.profiles(), 200, 30);
  }
  return err(404, "Not found.");
}

// Filter params are numbers only. A value that isn't a finite number is ignored (not a 400); numbers are clamped to 0..1e15.
export const filters = parseFilters; // every list filter: public/js/filterspec.js

const IMG_MAX = 512 * 1024;
// The coin's own metadata image, fetched once and cached at the edge for a day. Only raster formats pass (checked by
// magic bytes), so nothing script-capable (SVG, HTML) is ever served from our origin.
async function image(mint, src) {
  const tries = imageSources(mint, src);
  if (!tries.length) return err(404, "No image.");
  let last = err(502, "Image host didn't answer.");
  for (const url of tries) {
    let r;
    try { r = await fetch(url, { cf: { cacheTtl: 86400, cacheEverything: true }, signal: AbortSignal.timeout(6000), headers: { accept: "image/*" } }); } catch { continue; }
    if (!r.ok) continue;
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length > IMG_MAX) { last = err(413, "Image too big."); continue; }
    const type = sniff(buf);
    if (!type) { last = err(415, "Not an image we serve."); continue; }
    return new Response(buf, { headers: { "content-type": type, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" } });
  }
  return last;
}
// ipfs.io, dweb.link and gateway.pinata.cloud refuse or throttle Cloudflare's egress (429/502 from the preview), so pump coins
// try pump.fun's own small thumbnail first, and IPFS links go through pump's Pinata gateway before the original URL.
export function imageSources(mint, src) {
  const out = [];
  if (mint.endsWith("pump")) out.push(`https://images.pump.fun/coin-image/${mint}?variant=86x86`);
  if (src?.startsWith("https://")) {
    const cid = src.match(/\/ipfs\/([A-Za-z0-9]{46,64})/)?.[1];
    if (cid) out.push(`https://pump.mypinata.cloud/ipfs/${cid}`);
    out.push(src);
  }
  return out;
}
export function sniff(b) {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

// Holders cost 2-3 RPC calls a miss, so each IP gets 20 a minute here, on top of the shared 120 binding (best effort: per isolate).
const holderHits = new Map();
function holderOk(ip) {
  const t = Date.now(), hits = (holderHits.get(ip) || []).filter((x) => x > t - 60_000);
  if (hits.length >= 20) return false;
  hits.push(t); holderHits.set(ip, hits);
  if (holderHits.size > 5000) holderHits.delete(holderHits.keys().next().value);
  return true;
}
