// opendex rules. Pure integer maths, mirrored line for line in lean/Opendex/Rules.lean and checked by test/lean-diff.test.mjs.
// Change a rule here and in Lean together, or the diff test fails.

export const LIQ_MIN = 1_000_000_000; // 1 SOL of quote liquidity, in lamports
export const TRADES_MIN = 20; // trades in the last hour
export const BUYS_MIN = 5; // buys in the last hour
export const TRADES_CAP = 2000; // trades past this add nothing, so bot spam can't buy rank
export const CLOCK_SKEW = 60; // seconds a signed update may be ahead of our clock
export const MAX_AGE = 600; // seconds a signed update stays valid
export const HOLDER_BPS = 10; // a wallet holding 0.1% of supply (10 basis points) may sign a profile (owner's rule, 2026-12-12)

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

/** balance and supply as raw-unit BigInts (pump supplies are 1e15 raw, past what a float holds exactly). */
export function holderOk(balance, supply) {
  return supply > 0n && balance * 10000n >= supply * BigInt(HOLDER_BPS);
}

/** Who may sign a profile: one of the coin's authorities, or a wallet holding at least HOLDER_BPS of supply. Never a shared authority. */
export function mayEdit(signer, authorities, balance = 0n, supply = 0n) {
  if (!signer || SHARED_AUTHORITIES.has(signer)) return false;
  return authorities.includes(signer) || holderOk(balance, supply);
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
export const WASH_TRADES = 100; // with at least this many trades in an hour...
export const WASH_PER_MAKER = 20; // ...more than this many trades per wallet is a bot farm (real runners on 2026-12-12: 1.4 to 10.5)
export const TOP10_MAX = 40; // % of supply the 10 biggest holders may own, not counting the curve or the pool (owner's rule, 2026-12-12)
export const CHURN_MIN_TRADES = 6; // a wallet with this many trades...
export const CHURN_NET = 0.03; // ...whose SOL in and SOL out differ by 3% or less is cycling volume, not holding
export const CHURN_SHARE = 0.5; // flag when such wallets make half the coin's tracked volume (2026-12-12: real runners 0 to 0.14, bot coins 0.5 to 1)...
export const CHURN_MIN_SOL = 100; // ...of at least this much SOL

/** Reasons a coin looks fake from its own numbers. c = a coin summary. */
export function suspectSelf(c) {
  const r = [];
  const onCurve = c.source === "pump" && !c.complete;
  // A graduated pump.fun pool starts at ~0.4x liquidity/mcap; above 1x the pool holds most of the supply, so its deployer seeded it.
  if (!onCurve && c.liqUsd > c.mcapUsd) r.push("seeded");
  if ((c.liqUsd < DUST_LIQ_USD && c.vol.h1 > DUST_VOL_USD) || (!onCurve && !(c.liqUsd >= EMPTY_LIQ_USD))) r.push("dust");
  const tx = c.txns.h1.buys + c.txns.h1.sells, mk = c.makers?.h1;
  if (mk != null && tx >= WASH_TRADES && tx > WASH_PER_MAKER * mk) r.push("wash");
  if (c.top10Pct != null && c.top10Pct > TOP10_MAX) r.push("holders");
  if (c._churn != null && c._churn >= CHURN_SHARE) r.push("churn");
  return r;
}

export const SNIPE_SECS = 15; // a wallet whose first trade came this soon after launch is a sniper

/** Share of supply still held by the creator and by snipers, from trades. Only right when every trade since launch was seen.
 *  entries = Map wallet -> { first, buys, bTok, sTok }, devs = Set of creator wallets, supply in raw units. */
export function earlyHold(entries, devs, createdAt, supply) {
  if (!supply) return null;
  let dev = 0, snipe = 0;
  for (const [w, e] of entries || []) {
    const held = Math.max(0, e.bTok - e.sTok);
    if (devs.has(w)) dev += held;
    else if (e.buys && e.first <= createdAt + SNIPE_SECS) snipe += held;
  }
  return { devPct: (dev / supply) * 100, sniperPct: (snipe / supply) * 100 };
}

/** Share of a coin's tracked SOL volume made by wallets that buy and sell about the same amount over many trades.
 *  entries = iterable of { buys, sells, bSol, sSol }. null when there is too little volume to judge. */
export function churnShare(entries) {
  let vol = 0, churn = 0;
  for (const e of entries || []) {
    const v = e.bSol + e.sSol;
    vol += v;
    if (e.buys && e.sells && e.buys + e.sells >= CHURN_MIN_TRADES && Math.abs(e.bSol - e.sSol) <= CHURN_NET * Math.max(e.bSol, e.sSol)) churn += v;
  }
  return vol >= CHURN_MIN_SOL ? churn / vol : null;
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
