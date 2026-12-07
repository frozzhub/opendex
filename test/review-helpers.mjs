// Review harness: runs the real Indexer Durable Object in Node with node:sqlite standing in for DO SQLite,
// and encodes pump/PumpSwap events from the same field specs as src/decode.js (copied, IDL order).
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { b58encode, b58decode, profileMessage, fieldsHash, validateFields } from "../src/profile.js";
import { DISC, PUMP, PUMPSWAP, WSOL } from "../src/decode.js";

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "cloudflare:workers") return { url: "data:text/javascript,export class DurableObject{constructor(ctx,env){this.ctx=ctx;this.env=env}}", shortCircuit: true };
    return next(spec, ctx);
  },
});

export { PUMP, PUMPSWAP, WSOL, b58encode };

export function fakeCtx() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    db,
    log: [],
    exec(q, ...params) {
      sql.log.push(q);
      let rows;
      if (!params.length && q.includes(";")) { db.exec(q); rows = []; } else rows = db.prepare(q).all(...params);
      return { toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator]() };
    },
  };
  let alarm = null;
  const ctx = {
    storage: {
      sql,
      getAlarm: async () => alarm,
      setAlarm: async (t) => { alarm = t; },
      transactionSync(fn) { db.exec("BEGIN"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } },
    },
    blockConcurrencyWhile(fn) { ctx.ready = fn(); return ctx.ready; },
  };
  return ctx;
}

export async function makeIndexer(env = {}) {
  const { Indexer } = await import("../src/indexer.js");
  const ctx = fakeCtx();
  const ix = new Indexer(ctx, { SOLANA_RPC_URL: "https://rpc.test/?api-key=test", ...env });
  await ctx.ready;
  ix.solUsd = 100;
  return { ix, ctx };
}

// ---- event encoder ----
const SPECS = {
  TradeEvent: "*mint:pk *sol:u64 *tokens:u64 *isBuy:bool *user:pk *ts:i64 *vSol:u64 *vTok:u64 *rSol:u64 rTok:u64 feeTo:pk feeBps:u64 fee:u64 *creator:pk cfBps:u64 cf:u64 tv:bool unc:u64 clm:u64 vol:u64 lu:i64 ix:str mayhem:bool cbBps:u64 cb:u64 bbBps:u64 bb:u64 holders:vec *quote:pk qa:u64 vq:u64 rq:u64 hrBps:u64 hr:u64 cfu:u64 qtf:u64 b0:u64",
  CreateEvent: "*name:str *symbol:str *uri:str *mint:pk *curve:pk *user:pk *creator:pk *ts:i64 vt:u64 vs:u64 rt:u64 sup:u64 tp:pk may:bool cash:bool quote:pk vq:u64 cfb:u64 hr:bool depth:u8",
  BuyEvent: "*ts:i64 *baseOut:u64 maxIn:u64 ub:u64 uq:u64 *poolBase:u64 *poolQuote:u64 *quoteIn:u64 lpBps:u64 lpFee:u64 pBps:u64 pFee:u64 *quoteInLp:u64 uqIn:u64 *pool:pk *user:pk uba:pk uqa:pk pfr:pk pfra:pk *coinCreator:pk ccBps:u64 cc:u64 tv:bool unc:u64 clm:u64 vol:u64 lu:i64 minOut:u64 ix:str cbBps:u64 cb:u64 bbBps:u64 bb:u64 vq:i128 boost:bool sup:u64 hrBps:u64 hr:u64 cfu:u64",
  CreatePoolEvent: "*ts:i64 idx:u16 *creator:pk *baseMint:pk *quoteMint:pk *baseDec:u8 *quoteDec:u8 bai:u64 qai:u64 pba:u64 pqa:u64 ml:u64 il:u64 lpo:u64 bump:u8 *pool:pk lpm:pk uba:pk uqa:pk *coinCreator:pk may:bool cfb:u64 cec:bool hr:bool",
};
const SIZE = { u64: 8, i64: 8, u8: 1, u16: 2, bool: 1, pk: 32, i128: 16 };
const discOf = (name) => Object.entries(DISC).find(([, [n]]) => n === name)[0];

export function encodeEvent(name, v) {
  const parts = [Uint8Array.from(Buffer.from(discOf(name), "hex"))];
  for (const f of SPECS[name].split(" ")) {
    const [n, t] = f.replace("*", "").split(":");
    const val = v[n];
    if (t === "str") { const s = Buffer.from(val ?? ""); const b = new Uint8Array(4 + s.length); new DataView(b.buffer).setUint32(0, s.length, true); b.set(s, 4); parts.push(b); continue; }
    if (t === "vec") { parts.push(new Uint8Array(4)); continue; }
    const b = new Uint8Array(SIZE[t]);
    const dv = new DataView(b.buffer);
    if (t === "u64" || t === "i64") dv.setBigUint64(0, BigInt(val ?? 0), true);
    else if (t === "u8" || t === "bool") b[0] = Number(val ?? 0);
    else if (t === "u16") dv.setUint16(0, val ?? 0, true);
    else if (t === "pk") { if (val) { const k = b58decode(val); b.set(k, 32 - k.length); } }
    parts.push(b);
  }
  return Buffer.concat(parts).toString("base64");
}

export const frame = (program, ...inner) => [`Program ${program} invoke [1]`, ...inner, `Program ${program} success`];
export const data = (name, v) => `Program data: ${encodeEvent(name, v)}`;
let sigN = 0;
export const note = (logs) => ({ signature: "sig" + ++sigN, slot: 1, logs });

export const addr = (n) => b58encode(new Uint8Array(32).fill(n));

export async function wallet() {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  return { priv: kp.privateKey, addr: b58encode(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))) };
}

export async function signProfile(w, mint, issued, fields = { description: "hi" }) {
  const f = validateFields(fields).fields;
  const message = profileMessage({ mint, signer: w.addr, issued, fieldsHash: await fieldsHash(f), bannerHash: null });
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, w.priv, new TextEncoder().encode(message)));
  return { mint, signer: w.addr, issued, fields, signature: Buffer.from(sig).toString("base64") };
}

/** Replace globalThis.fetch; handler(url, init, body) returns a plain object (JSON) or a Response. Returns { calls, restore }. */
export function mockFetch(handler) {
  const orig = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), init, body });
    const r = await handler(String(url), init, body);
    return r instanceof Response || r?.webSocket ? r : new Response(JSON.stringify(r));
  };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

export function poolAccountB64(baseMint, quoteMint, coinCreator) {
  const d = new Uint8Array(300);
  d.set([241, 154, 109, 4, 17, 177, 109, 188], 0);
  const put = (o, k) => { const b = b58decode(k); d.set(b, o + 32 - b.length); };
  put(43, baseMint); put(75, quoteMint); if (coinCreator) put(211, coinCreator);
  return Buffer.from(d).toString("base64");
}
