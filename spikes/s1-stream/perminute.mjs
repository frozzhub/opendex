// How many distinct coins (pump mints + PumpSwap pools) trade per minute, and how much SOL each moves. Sizes the DO row-write bill.
import { readFileSync } from "node:fs";
const url = readFileSync(new URL("../../.dev.vars", import.meta.url), "utf8").match(/SOLANA_RPC_URL=(.*)/)[1].trim().replace(/^"|"$/g, "");
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58 = (b) => { let n = BigInt("0x" + Buffer.from(b).toString("hex")), s = ""; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } return s; };
const TRADE = "bddb7fd34ee661ee", BUY = "67f4521f2cf57777", SELL = "3e2f370aa503dc2a";
const vol = new Map();
const ws = new WebSocket(url.replace(/^https/, "wss"));
ws.onopen = () => ["6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA"].forEach((p, i) => ws.send(JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "logsSubscribe", params: [{ mentions: [p] }, { commitment: "confirmed" }] })));
ws.onmessage = (m) => {
  const v = JSON.parse(m.data).params?.result?.value; if (!v || v.err) return;
  for (const l of v.logs) {
    if (!l.startsWith("Program data: ")) continue;
    const b = Buffer.from(l.slice(14), "base64"), d = b.subarray(0, 8).toString("hex");
    if (d === TRADE) { const k = b58(b.subarray(8, 40)); vol.set(k, (vol.get(k) || 0) + Number(b.readBigUInt64LE(40)) / 1e9); }
    else if (d === BUY || d === SELL) { const k = b58(b.subarray(120, 152)); vol.set(k, (vol.get(k) || 0) + Number(b.readBigUInt64LE(64)) / 1e9); }
  }
};
setTimeout(() => {
  ws.close();
  const vs = [...vol.values()];
  const over = (x) => vs.filter((v) => v >= x).length;
  console.log("distinct coins in 60s", vs.length, "| >=0.01 SOL", over(0.01), "| >=0.1", over(0.1), "| >=1", over(1), "| total SOL", vs.reduce((a, b) => a + b, 0).toFixed(0));
  process.exit(0);
}, 60_000);
