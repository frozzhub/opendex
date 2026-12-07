// Decode pump.fun and PumpSwap Anchor events from logsSubscribe notifications. Pure, no I/O, runs in Workers and Node.
// Layouts come from the official IDLs (github.com/pump-fun/pump-public-docs idl/pump.json and pump_amm.json, read 2026-12-07)
// and were checked against test/fixtures/stream.json. TradeEvent and CreateEvent consume exactly the event length.
// BuyEvent and SellEvent carry 8 trailing bytes the IDL does not list (a newer field); they are ignored.
// Events are trusted only when the program on top of the invoke stack is pump or PumpSwap: any program can print "Program data:".

export const PUMP = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const PUMPSWAP = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
export const WSOL = "So11111111111111111111111111111111111111112";
const NOPE = "11111111111111111111111111111111"; // all-zero pubkey = "none"

// First 8 bytes of sha256("event:<Name>"), precomputed because Workers have no sync sha256. test/decode.test.mjs recomputes them.
export const DISC = {
  bddb7fd34ee661ee: ["TradeEvent", PUMP],
  "1b72a94ddeeb6376": ["CreateEvent", PUMP],
  "5f72619cd42e9808": ["CompleteEvent", PUMP],
  "67f4521f2cf57777": ["BuyEvent", PUMPSWAP],
  "3e2f370aa503dc2a": ["SellEvent", PUMPSWAP],
  b1310cd2a076a774: ["CreatePoolEvent", PUMPSWAP],
};

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function b58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = "1" + out; }
  return out;
}

const SIZE = { u64: 8, i64: 8, u8: 1, u16: 2, bool: 1, pk: 32, i128: 16 };
// Field specs: "name:type", a leading * keeps the field, the rest are only skipped over. Order is the IDL order.
const SPECS = {
  TradeEvent: "*mint:pk *sol:u64 *tokens:u64 *isBuy:bool *user:pk *ts:i64 *vSol:u64 *vTok:u64 *rSol:u64 *rTok:u64 feeTo:pk feeBps:u64 fee:u64 *creator:pk cfBps:u64 cf:u64 tv:bool unc:u64 clm:u64 vol:u64 lu:i64 ix:str mayhem:bool cbBps:u64 cb:u64 bbBps:u64 bb:u64 holders:vec *quote:pk qa:u64 vq:u64 rq:u64 hrBps:u64 hr:u64 cfu:u64 qtf:u64 b0:u64",
  CreateEvent: "*name:str *symbol:str *uri:str *mint:pk *curve:pk *user:pk *creator:pk *ts:i64 vt:u64 vs:u64 *rt:u64 sup:u64 tp:pk may:bool cash:bool quote:pk vq:u64 cfb:u64 hr:bool depth:u8",
  CompleteEvent: "*user:pk *mint:pk *curve:pk *ts:i64 quote:pk",
  BuyEvent: "*ts:i64 *baseOut:u64 maxIn:u64 ub:u64 uq:u64 *poolBase:u64 *poolQuote:u64 *quoteIn:u64 lpBps:u64 lpFee:u64 pBps:u64 pFee:u64 *quoteInLp:u64 uqIn:u64 *pool:pk *user:pk uba:pk uqa:pk pfr:pk pfra:pk *coinCreator:pk ccBps:u64 cc:u64 tv:bool unc:u64 clm:u64 vol:u64 lu:i64 minOut:u64 ix:str cbBps:u64 cb:u64 bbBps:u64 bb:u64 vq:i128 boost:bool sup:u64 hrBps:u64 hr:u64 cfu:u64",
  SellEvent: "*ts:i64 *baseIn:u64 minOut:u64 ub:u64 uq:u64 *poolBase:u64 *poolQuote:u64 *quoteOut:u64 lpBps:u64 lpFee:u64 pBps:u64 pFee:u64 *quoteOutNoLp:u64 uqOut:u64 *pool:pk *user:pk uba:pk uqa:pk pfr:pk pfra:pk *coinCreator:pk ccBps:u64 cc:u64 cbBps:u64 cb:u64 bbBps:u64 bb:u64 vq:i128 boost:bool sup:u64 hrBps:u64 hr:u64 cfu:u64",
  CreatePoolEvent: "*ts:i64 idx:u16 *creator:pk *baseMint:pk *quoteMint:pk *baseDec:u8 *quoteDec:u8 bai:u64 qai:u64 pba:u64 pqa:u64 ml:u64 il:u64 lpo:u64 bump:u8 *pool:pk lpm:pk uba:pk uqa:pk *coinCreator:pk may:bool cfb:u64 cec:bool hr:bool",
};
const PARSED = Object.fromEntries(Object.entries(SPECS).map(([k, s]) => [k, s.split(" ").map((f) => { const keep = f[0] === "*"; const [n, t] = f.replace("*", "").split(":"); return [n, t, keep]; })]));

const td = new TextDecoder();
/** Decode event bytes (with the 8 byte discriminator) into the kept fields. u64 values are Numbers; sets unsafe=true if any exceeds 2^53 (seen on non-SOL pools); throws on short input. */
export function decodeEvent(name, bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = {};
  let o = 8;
  for (const [n, t, keep] of PARSED[name]) {
    let size = SIZE[t];
    if (t === "str") size = 4 + dv.getUint32(o, true);
    else if (t === "vec") size = 4 + dv.getUint32(o, true) * 34; // Shareholder = pubkey + u16
    if (o + size > bytes.length) throw new RangeError(name + ": short event at field " + n);
    if (keep) {
      if (t === "u64" || t === "i64") {
        const v = t === "u64" ? dv.getBigUint64(o, true) : dv.getBigInt64(o, true);
        if (v > 9007199254740991n || v < -9007199254740991n) out.unsafe = true; // lossy Number; callers must not use it
        out[n] = Number(v);
      } else if (t === "u8") out[n] = bytes[o];
      else if (t === "u16") out[n] = dv.getUint16(o, true);
      else if (t === "bool") out[n] = bytes[o] === 1;
      else if (t === "pk") out[n] = b58encode(bytes.subarray(o, o + 32));
      else if (t === "str") out[n] = td.decode(bytes.subarray(o + 4, o + size));
    }
    o += size;
  }
  out.trailing = bytes.length - o;
  return out;
}

const hex8 = (b) => { let s = ""; for (let i = 0; i < 8; i++) s += (b[i] < 16 ? "0" : "") + b[i].toString(16); return s; };
function b64(s) { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }

/** Walk the invoke stack; keep events printed while pump or PumpSwap is the executing program. */
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function emittedEvents(logs) {
  const stack = [], events = [];
  let spoofed = 0, truncated = false;
  for (const l of logs) {
    if (l.startsWith("Program data: ")) {
      let bytes;
      try { bytes = b64(l.slice(14)); } catch { continue; }
      if (bytes.length < 8) continue;
      const d = DISC[hex8(bytes)];
      if (!d) continue;
      const top = stack[stack.length - 1];
      if (top === d[1]) events.push({ program: top, name: d[0], bytes });
      else spoofed++;
    } else if (l.startsWith("Program ")) {
      // Programs can only log "Program log: …" / "Program data: …", so a line naming an address came from the runtime.
      // Pop only the frame on top: a logged "success" must never end PumpSwap's frame early.
      const p = l.slice(8).split(" ");
      if (!ADDRESS.test(p[0])) continue;
      if (p[1] === "invoke") stack.push(p[0]);
      else if ((p[1] === "success" || p[1] === "failed:") && stack[stack.length - 1] === p[0]) stack.pop();
    } else if (l.startsWith("Log truncated")) truncated = true;
  }
  return { events, spoofed, truncated };
}

const none = (k) => (!k || k === NOPE ? null : k);

/**
 * AMM reserves in Buy/SellEvent are the pool BEFORE the trade. Evidence (fixture, 418 consecutive events on the same pool):
 * next.pool_base == this.pool_base -/+ base amount every time (418 of 418, 0 equal to the same value), and next.pool_quote - this.pool_quote
 * == quote_amount_in_with_lp_fee (buy) or -quote_amount_out_without_lp_fee (sell) in all but ~23 cross-transaction cases.
 * So the post-trade reserves are computed here.
 */
export function parseNotification({ signature, slot, logs }, poolInfo = () => undefined) {
  const { events, spoofed, truncated } = emittedEvents(logs);
  const r = { trades: [], creates: [], completes: [], pools: [], unknownPools: [], counts: { spoofed, truncated: truncated ? 1 : 0, nonSolQuote: 0, bad: 0 } };
  const decoded = [];
  for (const e of events) {
    try { decoded.push([e.name, decodeEvent(e.name, e.bytes)]); } catch { r.counts.bad++; }
  }
  for (const [name, d] of decoded) {
    if (name !== "BuyEvent" && name !== "SellEvent" && d.unsafe && name !== "CreatePoolEvent") { d.skip = true; r.counts.bad++; }
  }
  const local = new Map();
  for (const [name, d] of decoded) {
    if (name !== "CreatePoolEvent") continue;
    const p = { pool: d.pool, baseMint: d.baseMint, quoteMint: d.quoteMint, baseDecimals: d.baseDec, quoteDecimals: d.quoteDec, coinCreator: none(d.coinCreator), creator: d.creator, t: d.ts };
    r.pools.push(p);
    local.set(d.pool, p);
  }
  const unknown = new Set();
  for (const [name, d] of decoded) {
    if (d.skip) continue;
    if (name === "TradeEvent") {
      if (d.quote !== WSOL && d.quote !== NOPE) { r.counts.nonSolQuote++; continue; }
      r.trades.push({ sig: signature, slot, t: d.ts, mint: d.mint, side: d.isBuy ? "buy" : "sell", sol: d.sol, tokens: d.tokens, reserveSol: d.vSol, reserveTokens: d.vTok, liqSol: d.rSol, rTok: d.rTok, user: d.user, creator: none(d.creator), source: "pump", pool: null });
    } else if (name === "CreateEvent") r.creates.push({ mint: d.mint, name: d.name, symbol: d.symbol, uri: d.uri, curve: d.curve, creator: d.creator, user: d.user, t: d.ts, rt: d.rt });
    else if (name === "CompleteEvent") r.completes.push({ mint: d.mint, t: d.ts });
    else if (name === "BuyEvent" || name === "SellEvent") {
      const info = local.get(d.pool) || poolInfo(d.pool);
      if (!info) { unknown.add(d.pool); continue; }
      const inverted = info.baseMint === WSOL && info.quoteMint !== WSOL; // about half of PumpSwap pools hold SOL as base (fixture: 45 of 92)
      if (info.baseMint === info.quoteMint || (!inverted && info.quoteMint !== WSOL)) { r.counts.nonSolQuote++; continue; }
      if (d.unsafe) { r.counts.bad++; continue; }
      if (inverted) {
        // Buying base (SOL) with the coin is a sell of the coin, and the other way round.
        const sell = name === "BuyEvent";
        const sol = sell ? d.baseOut : d.baseIn;
        const tokens = sell ? d.quoteIn : d.quoteOut;
        const solAfter = sell ? d.poolBase - sol : d.poolBase + sol;
        r.trades.push({ sig: signature, slot, t: d.ts, mint: info.quoteMint, side: sell ? "sell" : "buy", sol, tokens, reserveSol: solAfter, reserveTokens: sell ? d.poolQuote + d.quoteInLp : d.poolQuote - d.quoteOutNoLp, liqSol: solAfter, user: d.user, creator: none(d.coinCreator) || none(info.coinCreator), source: "pumpswap", pool: d.pool });
        continue;
      }
      const buy = name === "BuyEvent";
      const tokens = buy ? d.baseOut : d.baseIn;
      const quote = buy ? d.poolQuote + d.quoteInLp : d.poolQuote - d.quoteOutNoLp;
      r.trades.push({ sig: signature, slot, t: d.ts, mint: info.baseMint, side: buy ? "buy" : "sell", sol: buy ? d.quoteIn : d.quoteOut, tokens, reserveSol: quote, reserveTokens: buy ? d.poolBase - tokens : d.poolBase + tokens, liqSol: quote, user: d.user, creator: none(d.coinCreator) || none(info.coinCreator), source: "pumpswap", pool: d.pool });
    }
  }
  r.unknownPools = [...unknown];
  return r;
}
