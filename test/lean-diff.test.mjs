// Runs src/rules.js and the Lean model (lean/, exe opendex-rules) on the same generated cases and fails on any difference.
// Skipped if lake is not found.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as R from "../src/rules.js";

const leanDir = join(dirname(fileURLToPath(import.meta.url)), "..", "lean");
const sep = process.platform === "win32" ? ";" : ":";
const env = { ...process.env, PATH: `${process.env.PATH}${sep}${join(homedir(), ".elan", "bin")}` };
const ok = (cmd) => spawnSync(cmd, ["--version"], { env, encoding: "utf8", shell: false }).status === 0;
const elanLake = join(homedir(), ".elan", "bin", process.platform === "win32" ? "lake.exe" : "lake");
const lake = ok("lake") ? "lake" : existsSync(elanLake) ? elanLake : null;

// mulberry32, seeded
let seed = 0x0badf00d;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (n) => Math.floor(rnd() * n);
const pick = (a) => a[int(a.length)];
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const mint = () => Array.from({ length: 4 + int(40) }, () => B58[int(58)]).join("");
const SH = [...R.SHARED_AUTHORITIES][0];
const MAXV = 9e15;
const vol = () => {
  const k = int(6);
  if (k === 0) return int(1000);
  if (k === 1) return Math.floor(rnd() * 1e9);
  if (k === 2) return Math.floor(rnd() * 1e15);
  if (k === 3) { const r = int(9e7); return r * r + pick([-1, 0, 1]) < 0 ? 0 : r * r + pick([-1, 0, 1]); }
  if (k === 4) return pick([0, 1, 2, 3, 4, 8, 9, 15, 16, MAXV, MAXV - 1]);
  return Math.floor(rnd() * MAXV);
};
const around = (x) => pick([x - 1, x, x + 1]);
const cnt = () => pick([0, 1, 4, 5, 6, 10, 19, 20, 21, 1999, 2000, 2001, 5000, int(100), int(3000)]).valueOf();
const liq = () => pick([R.LIQ_MIN - 1, R.LIQ_MIN, R.LIQ_MIN + 1, 0, int(5e9), Math.floor(rnd() * 1e12)]);
const stats = () => {
  let b = Math.max(0, cnt()), s = Math.max(0, cnt());
  if (rnd() < 0.3) { b = Math.max(0, around(R.BUYS_MIN)); s = Math.max(0, around(R.TRADES_MIN) - b); }
  if (rnd() < 0.15) { b = Math.max(0, around(R.TRADES_CAP) - s); }
  return { vol1h: vol(), buys1h: b, sells1h: s, liq: liq() };
};
const sf = (x) => `${x.vol1h} ${x.buys1h} ${x.sells1h} ${x.liq}`;
const auths = () => {
  const n = int(5);
  const l = Array.from({ length: n }, () => (rnd() < 0.2 ? SH : mint()));
  return l;
};

const cases = [];
const add = (line, expect) => cases.push({ line, expect });
const sign = (x) => String(Math.sign(x));

function addCmp(a, b, ma, mb) {
  add(`cmp ${sf(a)} ${ma} ${sf(b)} ${mb}`, sign(R.compareRank({ stats: a, mint: ma }, { stats: b, mint: mb })));
}
function addEdit(signer, a) {
  add(`edit ${signer === "" ? "-" : signer} ${a.length ? a.join(",") : "-"}`, R.canEdit(signer, a) ? "1" : "0");
}
function addMay(signer, a, bal, sup) {
  add(`mayedit ${signer === "" ? "-" : signer} ${a.length ? a.join(",") : "-"} ${bal} ${sup}`, R.mayEdit(signer, a, BigInt(bal), BigInt(sup)) ? "1" : "0");
}
function addNewer(i, p, n) {
  if (i < 0 || p < 0 || n < 0) return;
  add(`newer ${i} ${p} ${n}`, R.newer(i, p, n) ? "1" : "0");
}

// isqrt: perfect squares and neighbours up to ~1e15, and the top of the safe range
for (let e = 0; e <= 47; e++) {
  const r = Math.floor(2 ** (e / 1.5 + 0)); // spread of roots
  for (const k of [r, r + 1, Math.max(0, r - 1)]) {
    const sq = k * k;
    if (sq > MAXV) continue;
    for (const n of [sq - 1, sq, sq + 1]) if (n >= 0) add(`isqrt ${n}`, String(R.isqrt(n)));
  }
}
for (const n of [0, 1, 2, 3, 4, 1e15, 1e15 - 1, 1e15 + 1, MAXV, MAXV - 1]) add(`isqrt ${n}`, String(R.isqrt(n)));

// exact thresholds
const base = { vol1h: 4_000_000, buys1h: 10, sells1h: 20, liq: R.LIQ_MIN };
for (const liqv of [R.LIQ_MIN - 1, R.LIQ_MIN, R.LIQ_MIN + 1])
  for (const b of [R.BUYS_MIN - 1, R.BUYS_MIN, R.BUYS_MIN + 1])
    for (const t of [R.TRADES_MIN - 1, R.TRADES_MIN, R.TRADES_MIN + 1, R.TRADES_CAP - 1, R.TRADES_CAP, R.TRADES_CAP + 1])
      if (t >= b) {
        const s = { ...base, liq: liqv, buys1h: b, sells1h: t - b };
        add(`score ${sf(s)}`, String(R.trendScore(s)));
        add(`listed ${sf(s)}`, R.listed(s) ? "1" : "0");
      }

// equal scores, different mints (both orders), and same everything
const e = { vol1h: 1_000_000, buys1h: 30, sells1h: 30, liq: R.LIQ_MIN };
for (const [x, y] of [["a", "b"], ["b", "a"], ["a", "a"], ["Z", "a"], ["a", "aa"], ["abc", "abd"], ["1", "9"]]) addCmp(e, e, x, y);
addCmp(e, { ...e, vol1h: 1_000_001 }, "a", "b");
addCmp(e, { ...e, liq: 0 }, "z", "a");
addCmp({ ...e, liq: 0 }, { ...e, buys1h: 0 }, "b", "a"); // both unlisted: score 0 each

// authorities
addEdit("", ["a"]); addEdit("", []); addEdit(SH, [SH]); addEdit(SH, [SH, "x"]);
addEdit("x", ["x", SH]); addEdit("x", []); addEdit("x", ["y", "x"]); addEdit("x", ["xx"]);

// holders: ±1 around exactly 0.1% of pump's 1e15 raw supply (past float precision), zero supply, shared and empty signers
for (const sup of [0, 1, 999, 1000, 1001, 1e15, 999_999_999_999_999, 18_446_744_073_709_551_615n])
  for (const d of [-1n, 0n, 1n]) {
    const need = (BigInt(sup) * BigInt(R.HOLDER_BPS) + 9999n) / 10000n; // smallest balance that passes
    const bal = need + d < 0n ? 0n : need + d;
    addMay("x", [], bal, sup); addMay("x", ["y"], bal, sup); addMay(SH, [SH], bal, sup); addMay("", [], bal, sup); addMay("x", ["x"], 0, sup);
  }

// signed-update window, ±1 around each edge
for (const now of [0, 1, 59, 60, 61, 599, 600, 601, 1_000_000, 1_700_000_000])
  for (const prev of [0, 5, now - 700, now - 300])
    for (const i of [now + R.CLOCK_SKEW - 1, now + R.CLOCK_SKEW, now + R.CLOCK_SKEW + 1, now - R.MAX_AGE - 1, now - R.MAX_AGE, now - R.MAX_AGE + 1, now, prev, prev + 1, prev - 1])
      addNewer(i, Math.max(0, prev), now);

// random fill to 20,000
while (cases.length < 20000) {
  const k = int(5);
  if (k === 0) { const s = stats(); add(`score ${sf(s)}`, String(R.trendScore(s))); }
  else if (k === 1) { const s = stats(); add(`listed ${sf(s)}`, R.listed(s) ? "1" : "0"); }
  else if (k === 2) {
    const a = stats();
    const b = rnd() < 0.4 ? { ...a } : stats();
    const ma = mint();
    addCmp(a, b, ma, rnd() < 0.3 ? ma : mint());
  } else if (k === 3) {
    const a = auths();
    addEdit(pick([...a, mint(), SH, ""]), a);
  } else {
    const now = pick([int(2000), 1_700_000_000 + int(1e6)]);
    const i = rnd() < 0.5 ? now + int(1400) - 700 : int(now + 1000);
    addNewer(i, rnd() < 0.2 ? 0 : int(Math.max(1, i + 200)), now);
  }
}

test("lean model agrees with src/rules.js", { skip: lake ? false : "lake not found (install elan, or add ~/.elan/bin to PATH)" }, (t) => {
  const run = (args, input) => spawnSync(lake, args, { cwd: leanDir, env, input, encoding: "utf8", maxBuffer: 1 << 28 });
  const t0 = Date.now();
  const b = run(["build"]);
  assert.equal(b.status, 0, `lake build failed:\n${b.stdout}\n${b.stderr}`);
  const exe = join(leanDir, ".lake", "build", "bin", process.platform === "win32" ? "opendex-rules.exe" : "opendex-rules");
  assert.ok(existsSync(exe), "exe missing");
  const r = spawnSync(exe, [], { input: cases.map((c) => c.line).join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.split("\n").filter((l) => l !== "").map((l) => l.trim());
  assert.equal(out.length, cases.length, "line count");
  const bad = [];
  cases.forEach((c, i) => { if (out[i] !== c.expect) bad.push(`${c.line} -> lean ${out[i]}, js ${c.expect}`); });
  t.diagnostic(`${cases.length} cases, ${bad.length} mismatches, ${Date.now() - t0} ms`);
  assert.deepEqual(bad.slice(0, 20), []);
});
