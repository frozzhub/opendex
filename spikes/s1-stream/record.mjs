// Record a test fixture: successful pump.fun / PumpSwap notifications, keeping only invoke/success/data log lines.
// Usage: node record.mjs <seconds> <max>. Writes ../../test/fixtures/stream.json. Reads SOLANA_RPC_URL from ../../.dev.vars.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const url = readFileSync(new URL("../../.dev.vars", import.meta.url), "utf8").match(/SOLANA_RPC_URL=(.*)/)[1].trim().replace(/^"|"$/g, "");
const P = ["6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA"];
const [secs, max] = [Number(process.argv[2] || 60), Number(process.argv[3] || 1500)];
const out = [], seen = new Set();
const ws = new WebSocket(url.replace(/^https/, "wss"));
ws.onopen = () => P.forEach((p, i) => ws.send(JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "logsSubscribe", params: [{ mentions: [p] }, { commitment: "confirmed" }] })));
ws.onmessage = (m) => {
  const d = JSON.parse(m.data), r = d.params?.result; if (!r || r.value.err || seen.has(r.value.signature)) return;
  seen.add(r.value.signature);
  const logs = r.value.logs.filter((l) => / invoke \[| success$| failed|^Program data: |^Log truncated/.test(l));
  if (logs.some((l) => l.startsWith("Program data: "))) out.push({ slot: r.context.slot, signature: r.value.signature, logs });
  if (out.length >= max) done();
};
const done = () => { ws.close(); mkdirSync(new URL("../../test/fixtures/", import.meta.url), { recursive: true }); writeFileSync(new URL("../../test/fixtures/stream.json", import.meta.url), JSON.stringify(out)); console.log("recorded", out.length); process.exit(0); };
setTimeout(done, secs * 1000);
