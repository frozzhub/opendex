// opendex rules. Pure integer maths, mirrored line for line in lean/Opendex/Rules.lean and checked by test/lean-diff.test.mjs.
// Change a rule here and in Lean together, or the diff test fails.

export const LIQ_MIN = 1_000_000_000; // 1 SOL of quote liquidity, in lamports
export const TRADES_MIN = 20; // trades in the last hour
export const BUYS_MIN = 5; // buys in the last hour
export const TRADES_CAP = 2000; // trades past this add nothing, so bot spam can't buy rank
export const CLOCK_SKEW = 60; // seconds a signed update may be ahead of our clock
export const MAX_AGE = 600; // seconds a signed update stays valid

// Authorities shared by every coin of a launchpad. Holding one says nothing about a single coin, so it never edits a profile.
export const SHARED_AUTHORITIES = new Set([
  "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM", // pump.fun metadata update authority
]);

/** floor(sqrt(n)) for a non-negative safe integer, exact (Math.sqrt alone can be off by one near squares). */
export function isqrt(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("isqrt needs a non-negative safe integer");
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

/** s = { vol1h, buys1h, sells1h, liq } in lamports and counts. Same bar for every coin; nothing else is an input. */
export function listed(s) {
  return s.liq >= LIQ_MIN && s.buys1h + s.sells1h >= TRADES_MIN && s.buys1h >= BUYS_MIN;
}

export function trendScore(s) {
  return listed(s) ? isqrt(s.vol1h) * Math.min(s.buys1h + s.sells1h, TRADES_CAP) : 0;
}

/** Highest score first; equal scores by mint address, so the order never depends on arrival or anything else. */
export function compareRank(a, b) {
  const d = trendScore(b.stats) - trendScore(a.stats);
  return d !== 0 ? Math.sign(d) : a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0;
}

/** authorities = the coin's known authorities: creator(s) from pump events, update authority, mint authority (nulls allowed). */
export function canEdit(signer, authorities) {
  if (!signer || SHARED_AUTHORITIES.has(signer)) return false;
  return authorities.includes(signer);
}

/** A signed update is taken only if it is newer than the stored one and was signed in the last MAX_AGE seconds. prevIssued = 0 when none. */
export function newer(issued, prevIssued, now) {
  return issued > prevIssued && issued <= now + CLOCK_SKEW && issued + MAX_AGE >= now;
}

// ---------- Fake-coin filter ----------
// Not part of the Lean-proved rank: a published display rule, on by default in every list, off with ?suspect=1.
// Thresholds were set from the live top 100 on 2026-12-08 (61 of 100 trending coins were copies, seeded pools or dust churn).
export const DUST_LIQ_USD = 2_000; // under this much liquidity...
export const DUST_VOL_USD = 20_000; // ...this much volume in an hour is bots trading with themselves
export const EMPTY_LIQ_USD = 100; // a pool with less than this can show any price (QRL on 2026-12-08: $3.7B mcap on $0.25)
export const WASH_TRADES = 300; // with at least this many trades in an hour...
export const WASH_PER_MAKER = 50; // ...more than this many trades per wallet is one bot farm

/** Reasons a coin looks fake from its own numbers. c = a coin summary. */
export function suspectSelf(c) {
  const r = [];
  const onCurve = c.source === "pump" && !c.complete;
  // A graduated pump.fun pool starts at ~0.4x liquidity/mcap; above 1x the pool holds most of the supply, so its deployer seeded it.
  if (!onCurve && c.liqUsd > c.mcapUsd) r.push("seeded");
  if ((c.liqUsd < DUST_LIQ_USD && c.vol.h1 > DUST_VOL_USD) || (!onCurve && !(c.liqUsd >= EMPTY_LIQ_USD))) r.push("dust");
  const tx = c.txns.h1.buys + c.txns.h1.sells, mk = c.makers?.h1;
  if (mk != null && tx >= WASH_TRADES && tx > WASH_PER_MAKER * mk) r.push("wash");
  return r;
}

export const tickerKey = (s) => String(s || "").trim().toLowerCase().replace(/^\$/, "");

/** For each ticker, the coin that owns it: the most liquidity among coins with no other reason to suspect them.
 *  Liquidity, not market cap: a pool with a few dollars in it can show any market cap, but SOL in the pool is real money.
 *  Every other coin with that ticker is a copy. rows must carry .suspect from suspectSelf. Returns Map(tickerKey -> mint). */
export function tickerOwners(rows) {
  const best = new Map();
  for (const c of rows) {
    const k = tickerKey(c.symbol);
    if (!k || c.suspect.length) continue;
    const b = best.get(k);
    if (!b || c.liqUsd > b.liqUsd || (c.liqUsd === b.liqUsd && c.mint < b.mint)) best.set(k, c);
  }
  return new Map([...best].map(([k, c]) => [k, c.mint]));
}
