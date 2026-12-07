// Decode the first sample of each event from sample.out.json with guessed layouts; check lengths line up.
import { readFileSync } from "node:fs";
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58 = (b) => { let n = BigInt("0x" + Buffer.from(b).toString("hex")), s = ""; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } for (const x of b) { if (x) break; s = "1" + s; } return s; };
function reader(buf) {
  let o = 8; return {
    pk: () => b58(buf.subarray(o, (o += 32))), u64: () => buf.readBigUInt64LE((o += 8) - 8), i64: () => buf.readBigInt64LE((o += 8) - 8),
    u8: () => buf[o++], u16: () => buf.readUInt16LE((o += 2) - 2), bool: () => !!buf[o++],
    str: () => { const n = buf.readUInt32LE(o); o += 4; return buf.subarray(o, (o += n)).toString("utf8"); }, get off() { return o; }, len: buf.length,
  };
}
const s = JSON.parse(readFileSync(new URL("./sample.out.json", import.meta.url))).samples;
const L = {
  TradeEvent: (r) => ({ mint: r.pk(), sol: r.u64(), tok: r.u64(), isBuy: r.bool(), user: r.pk(), ts: r.i64(), vSol: r.u64(), vTok: r.u64(), rSol: r.u64(), rTok: r.u64() }),
  CreateEvent: (r) => ({ name: r.str(), symbol: r.str(), uri: r.str(), mint: r.pk(), curve: r.pk(), user: r.pk(), creator: r.pk(), ts: r.i64() }),
  BuyEvent: (r) => ({ ts: r.i64(), baseOut: r.u64(), maxQuoteIn: r.u64(), uBase: r.u64(), uQuote: r.u64(), poolBase: r.u64(), poolQuote: r.u64(), quoteIn: r.u64(), lpBps: r.u64(), lpFee: r.u64(), protBps: r.u64(), protFee: r.u64(), quoteInWithLp: r.u64(), userQuoteIn: r.u64(), pool: r.pk(), user: r.pk() }),
  SellEvent: (r) => ({ ts: r.i64(), baseIn: r.u64(), minQuoteOut: r.u64(), uBase: r.u64(), uQuote: r.u64(), poolBase: r.u64(), poolQuote: r.u64(), quoteOut: r.u64(), lpBps: r.u64(), lpFee: r.u64(), protBps: r.u64(), protFee: r.u64(), quoteOutNoLp: r.u64(), userQuoteOut: r.u64(), pool: r.pk(), user: r.pk() }),
  CompleteEvent: (r) => ({ user: r.pk(), mint: r.pk(), curve: r.pk(), ts: r.i64() }),
  CreatePoolEvent: (r) => ({ ts: r.i64(), index: r.u16(), creator: r.pk(), baseMint: r.pk(), quoteMint: r.pk() }),
};
for (const [k, f] of Object.entries(L)) {
  if (!s[k]) { console.log(k, "no sample"); continue; }
  const r = reader(Buffer.from(s[k].b64, "base64"));
  console.log(k, "len", r.len, s[k].sig.slice(0, 12), JSON.stringify(f(r), (_, v) => (typeof v === "bigint" ? v.toString() : v)), "read to", r.off);
}
