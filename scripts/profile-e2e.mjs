// End-to-end check of POST /api/profile against a running Worker, with a throwaway key that is NOT the coin's authority.
// Expects 403 (valid signature, not an authority) and 400 (tampered field). Usage: node scripts/profile-e2e.mjs <base url> <mint>
import { profileMessage, fieldsHash, b58encode } from "../src/profile.js";

const [base, mint] = process.argv.slice(2);
const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const signer = b58encode(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
const fields = { description: "e2e check", website: "https://example.com", x: "", telegram: "", discord: "" };
const issued = Math.floor(Date.now() / 1000);
const message = profileMessage({ mint, signer, issued, fieldsHash: await fieldsHash(fields), bannerHash: null });
const signature = Buffer.from(await crypto.subtle.sign("Ed25519", kp.privateKey, new TextEncoder().encode(message))).toString("base64");
const post = async (body) => {
  const r = await fetch(`${base}/api/profile`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return [r.status, (await r.json()).error];
};
const results = {
  notAuthority: await post({ mint, signer, issued, fields, signature }),
  tampered: await post({ mint, signer, issued, fields: { ...fields, website: "https://evil.example" }, signature }),
  badMint: await post({ mint: "nope", signer, issued, fields, signature }),
};
console.log(JSON.stringify(results, null, 1));
const ok = results.notAuthority[0] === 403 && results.tampered[0] >= 400 && results.tampered[0] < 500 && results.badMint[0] >= 400 && results.badMint[0] < 500;
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
