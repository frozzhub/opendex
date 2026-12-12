// Helius RPC / DAS helpers, Jupiter SOL price, pump.fun metadata images. env.SOLANA_RPC_URL carries the api key: never log it.
import { b58encode } from "./profile.js";

export const PUMP_AMM = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const SOL_MINT = "So11111111111111111111111111111111111111112";

// Secrets set through PowerShell can arrive with a BOM (trim() removes it) or quotes.
export const rpcUrl = (env) => String(env.SOLANA_RPC_URL || "").trim().replace(/^"|"$/g, "");

export async function rpc(env, method, params) {
  const res = await fetch(rpcUrl(env), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = await res.json();
  if (j.error) throw new Error(`rpc ${method}: ${j.error.message || "error"}`);
  return j.result;
}

function chunks(list, n) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

/** Map mint -> { name, symbol, image, decimals, supply, updateAuthority, mintAuthority, freezeAuthority, mutable }. Unknown mints are absent. */
export async function assetsBatch(env, mints) {
  const out = new Map();
  for (const ids of chunks(mints, 1000)) {
    const list = await rpc(env, "getAssetBatch", { ids });
    for (const a of list || []) {
      if (!a || !a.id) continue;
      const ti = a.token_info || {};
      out.set(a.id, {
        name: a.content?.metadata?.name ?? "",
        symbol: a.content?.metadata?.symbol ?? ti.symbol ?? "",
        image: a.content?.links?.image ?? null,
        uri: a.content?.json_uri || null,
        decimals: ti.decimals ?? null,
        supply: ti.supply != null ? Number(ti.supply) : null,
        updateAuthority: a.authorities?.find((x) => x.scopes?.includes("full"))?.address ?? a.authorities?.[0]?.address ?? null,
        mintAuthority: ti.mint_authority ?? null,
        freezeAuthority: ti.freeze_authority ?? null,
        mutable: !!a.mutable,
      });
    }
  }
  return out;
}

// pump_amm Pool: 8 disc, bump u8, index u16, creator, base_mint @43, quote_mint @75, lp_mint, base acct, quote acct, lp_supply u64, coin_creator @211.
const POOL_DISC = [241, 154, 109, 4, 17, 177, 109, 188];
export function decodePool(data) {
  if (data.length < 243 || POOL_DISC.some((b, i) => data[i] !== b)) return null;
  return {
    baseMint: b58encode(data.subarray(43, 75)),
    quoteMint: b58encode(data.subarray(75, 107)),
    coinCreator: b58encode(data.subarray(211, 243)),
  };
}

/** Map pool -> { baseMint, quoteMint, coinCreator }. Accounts that are missing, foreign or malformed are skipped. */
export async function poolAccounts(env, pools) {
  const out = new Map();
  for (const keys of chunks(pools, 100)) {
    const r = await rpc(env, "getMultipleAccounts", [keys, { encoding: "base64" }]);
    (r?.value || []).forEach((acc, i) => {
      if (!acc || acc.owner !== PUMP_AMM) return;
      const d = decodePool(Uint8Array.from(atob(acc.data[0]), (c) => c.charCodeAt(0)));
      if (d) out.set(keys[i], d);
    });
  }
  return out;
}

export async function solUsd() {
  const res = await fetch(`https://lite-api.jup.ag/price/v3?ids=${SOL_MINT}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`jupiter price ${res.status}`);
  const p = (await res.json())?.[SOL_MINT]?.usdPrice;
  if (typeof p !== "number" || !(p > 0)) throw new Error("jupiter price missing");
  return p;
}

const URI_MAX = 64 * 1024;
/** Fetch a metadata JSON and return its image string, or null. Never throws. */
export async function uriImage(uri) {
  const img = (await uriJson(uri))?.image;
  return typeof img === "string" ? img : null;
}

/** The token's off-chain metadata JSON, or null. Size-capped, 5 s timeout, http(s) only. */
export async function uriJson(uri) {
  try {
    const u = new URL(uri);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const res = await fetch(u.href, { signal: AbortSignal.timeout(5000), redirect: "follow" });
    if (!res.ok) return null;
    const len = Number(res.headers.get("content-length"));
    if (len > URI_MAX) return null;
    const reader = res.body.getReader();
    const parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > URI_MAX) { reader.cancel().catch(() => {}); return null; }
      parts.push(value);
    }
    const text = new TextDecoder().decode(await new Blob(parts).arrayBuffer());
    const j = JSON.parse(text);
    return j && typeof j === "object" ? j : null;
  } catch {
    return null;
  }
}

/** A coin's metadata JSON through the IPFS gateways that answer, or null. Never throws. */
export async function metaJson(uri) {
  if (!uri) return null;
  const cid = uri.match(/\/ipfs\/([A-Za-z0-9]{46,64})/)?.[1];
  // ipfs.io now answers 429 and pump's Pinata gateway serves only what pump pinned; Filebase served the rest (checked 2026-12-08)
  for (const u of cid ? [`https://ipfs.filebase.io/ipfs/${cid}`, `https://pump.mypinata.cloud/ipfs/${cid}`, uri] : [uri]) {
    const j = await uriJson(u);
    if (j) return j;
  }
  return null;
}
const LINK_HOSTS = { twitter: /^(www\.)?(x|twitter)\.com$/, telegram: /^(www\.)?(t\.me|telegram\.me)$/, website: /./ };
export function cleanMeta(j) {
  const description = typeof j?.description === "string" ? j.description.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, 600) : "";
  const links = [];
  for (const [kind, re] of Object.entries(LINK_HOSTS)) {
    let raw = j?.[kind] ?? j?.extensions?.[kind];
    if (typeof raw !== "string" || raw.length > 300) continue;
    raw = raw.trim();
    if (kind === "telegram" && /^t\.me\//i.test(raw)) raw = "https://" + raw;
    if (kind === "twitter" && /^@?\w{1,15}$/.test(raw)) raw = "https://x.com/" + raw.replace("@", "");
    try { const u = new URL(raw); if (u.protocol === "https:" && re.test(u.hostname) && !u.username && !u.password) links.push({ kind, url: u.href }); } catch {}
  }
  return { description, links };
}


/** One spelling per link, so two coins pointing at the same X account, chat or site compare equal. */
export function linkKey(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^twitter\.com$/, "x.com").replace(/^telegram\.me$/, "t.me");
    return "https://" + host + u.pathname.replace(/\/+$/, "").toLowerCase();
  } catch { return null; }
}
