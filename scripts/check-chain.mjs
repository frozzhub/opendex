// Live check of src/chain.js against Helius. Run by hand: node scripts/check-chain.mjs. Never prints the RPC URL.
import { readFileSync } from "node:fs";
import { assetsBatch, poolAccounts, solUsd, uriImage } from "../src/chain.js";
import { b58encode } from "../src/profile.js";

const env = {};
for (const l of readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").replace(/^﻿/, "").split(/\r?\n/)) {
  const m = l.match(/^SOLANA_RPC_URL=(.*)$/);
  if (m) env.SOLANA_RPC_URL = m[1].trim().replace(/^["']|["']$/g, "");
}
const stream = JSON.parse(readFileSync(new URL("../test/fixtures/stream.json", import.meta.url), "utf8"));
const pumpMints = new Set();
for (const n of stream) for (const l of n.logs) {
  if (!l.startsWith("Program data: ")) continue;
  const b = Buffer.from(l.slice(14), "base64");
  if (b.length >= 40) { const m = b58encode(b.subarray(8, 40)); if (m.endsWith("pump")) pumpMints.add(m); }
  if (pumpMints.size >= 2) break;
}
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const mints = [...pumpMints].slice(0, 2).concat(WIF, "11111111111111111111111111111111");
const a = await assetsBatch(env, mints);
for (const m of mints) console.log(m, JSON.stringify(a.get(m) ?? null));
const pool = "EqPDoXhYAgtupSPYUXnGxWyiGNKH1ZiFCVqCDJvQjH9k";
const p = await poolAccounts(env, [pool]);
console.log("pool", JSON.stringify([...p]));
console.log("solUsd", await solUsd());
const first = a.get(mints[0]);
console.log("uriImage null for junk:", await uriImage("ftp://x"));
