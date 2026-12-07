// Solana findProgramAddress in plain JS: sha256 from WebCrypto, ed25519 on-curve check with BigInt (no dependency).
import { b58decode, b58encode } from "./profile.js";

const P = 2n ** 255n - 19n;
const pw = (b, e) => { let r = 1n; b %= P; while (e) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; } return r; };
const D = (P - (121665n * pw(121666n, P - 2n)) % P) % P;

export function onCurve(bytes) {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
  if (y >= P) return false;
  const u = (y * y - 1n + P) % P, v = (D * y * y + 1n) % P;
  const x = (u * pw(v, 3n) % P) * pw(u * pw(v, 7n), (P - 5n) / 8n) % P;
  const vx2 = (v * x * x) % P;
  return vx2 === u || vx2 === (P - u) % P;
}

export async function findPda(seeds, program) {
  const prog = b58decode(program), tail = new TextEncoder().encode("ProgramDerivedAddress");
  for (let bump = 255; bump >= 0; bump--) {
    const parts = [...seeds, Uint8Array.of(bump), prog, tail];
    const buf = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { buf.set(p, o); o += p.length; }
    const out = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
    if (!onCurve(out)) return b58encode(out);
  }
  return null;
}

/** The pump.fun bonding curve account of a mint. */
export const bondingCurve = (mint) => findPda([new TextEncoder().encode("bonding-curve"), b58decode(mint)], PUMP_PROGRAM);
const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";

// Synchronous twin for the per-trade path (nodejs_compat gives node:crypto in Workers).
import { createHash } from "node:crypto";
function findPdaSync(seeds, program) {
  const prog = b58decode(program);
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash("sha256");
    for (const s of seeds) h.update(s);
    h.update(Uint8Array.of(bump)).update(prog).update("ProgramDerivedAddress");
    const out = new Uint8Array(h.digest());
    if (!onCurve(out)) return b58encode(out);
  }
  return null;
}
const PUMPSWAP_PROGRAM = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const WSOL_MINT = "So11111111111111111111111111111111111111112";
const enc = (s) => new TextEncoder().encode(s);
/** The PumpSwap pool pump.fun migrates a coin into: index 0, owned by pump's ["pool-authority", mint] PDA, base = mint, quote = WSOL. */
export function canonicalPool(mint) {
  const auth = findPdaSync([enc("pool-authority"), b58decode(mint)], PUMP_PROGRAM);
  return findPdaSync([enc("pool"), Uint8Array.of(0, 0), b58decode(auth), b58decode(mint), b58decode(WSOL_MINT)], PUMPSWAP_PROGRAM);
}
