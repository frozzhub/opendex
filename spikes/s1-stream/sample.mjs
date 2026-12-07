// Spike S1: what does a plain logsSubscribe on pump.fun and PumpSwap actually carry?
// Usage: node sample.mjs <seconds>. Reads SOLANA_RPC_URL from ../../.dev.vars, never prints it.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const url = readFileSync(new URL("../../.dev.vars", import.meta.url), "utf8").match(/SOLANA_RPC_URL=(.*)/)[1].trim().replace(/^"|"$/g, "");
const wss = url.replace(/^https/, "wss");
const PROGRAMS = { pump: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", pumpswap: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA" };
const disc = (n) => createHash("sha256").update(`event:${n}`).digest().subarray(0, 8).toString("hex");
const NAMES = Object.fromEntries(["TradeEvent", "CreateEvent", "CompleteEvent", "BuyEvent", "SellEvent", "CreatePoolEvent", "CompletePumpAmmMigrationEvent"].map((n) => [disc(n), n]));

const secs = Number(process.argv[2] || 30);
const stats = { pump: { tx: 0, err: 0, data: {}, ix: {} }, pumpswap: { tx: 0, err: 0, data: {}, ix: {} } };
const samples = {};
const ws = new WebSocket(wss);
const t0 = Date.now();
ws.onopen = () => Object.entries(PROGRAMS).forEach(([k, p], i) =>
  ws.send(JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "logsSubscribe", params: [{ mentions: [p] }, { commitment: "confirmed" }] })));
const subs = {};
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { subs[d.result] = Object.keys(PROGRAMS)[d.id - 1]; return; }
  const v = d.params?.result?.value; if (!v) return;
  const s = stats[subs[d.params.subscription]];
  s.tx++; if (v.err) { s.err++; return; }
  for (const l of v.logs) {
    const ix = l.match(/^Program log: Instruction: (\w+)/); if (ix) s.ix[ix[1]] = (s.ix[ix[1]] || 0) + 1;
    if (l.startsWith("Program data: ")) {
      const b = Buffer.from(l.slice(14), "base64"); const k = NAMES[b.subarray(0, 8).toString("hex")] || b.subarray(0, 8).toString("hex");
      s.data[k] = (s.data[k] || 0) + 1;
      if (!samples[k]) samples[k] = { sig: v.signature, len: b.length, b64: l.slice(14) };
    }
  }
};
setTimeout(() => {
  ws.close();
  const el = (Date.now() - t0) / 1000;
  const out = { seconds: el, at: new Date().toISOString(), stats, samples };
  writeFileSync(new URL("./sample.out.json", import.meta.url), JSON.stringify(out, null, 1));
  for (const [k, s] of Object.entries(stats)) console.log(k, "tx/s", (s.tx / el).toFixed(1), "failed", s.err, "data", JSON.stringify(s.data), "ix", JSON.stringify(s.ix));
}, secs * 1000);
