// Sample data for opendex, used only when the live API isn't answering or the address has ?mock=1 (common.js shows a
// "Sample data" bar whenever it is in use). The coins are real pump.fun coins: four were created in the recorded stream
// (test/fixtures/stream.json, 7 Dec 2026, decoded from their CreateEvents), one more traded there before its metadata
// arrived, and the rest are well-known pump.fun coins with their 30 Nov 2026 market caps. Every price, trade, wallet,
// signature and profile below is simulated. Shapes follow docs/API.md and src/indexer.js.
import { ApiError, b58encode, b64encode, b64decode, fieldsHash, profileMessage, sha256Hex, ed25519Verify, FIELD_KEYS } from "/js/common.js";

const SOL_USD = 61.85; // the preview's /api/health on 7 Dec 2026
const SHARED = "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM"; // pump.fun's shared metadata authority, src/rules.js
const LAUNCH_SOL = 2.7959e-8; // a pump.fun coin's first price in SOL (30 SOL / 1.073B tokens of virtual reserves)
const WINDOWS = { m5: 300, h1: 3600, h6: 21600, h24: 86400 };

// [mint, name, symbol, image, mcapUsd, liqUsd, vol24Usd, createdAt]
const OLD = [
  ["9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", "Fartcoin", "Fartcoin", "fartcoin.jpg", 80206832, 4658589, 174155, 1729231507],
  ["9PR7nCP9DpcUotnDPVLUBUZKu5WAYkwrCUx9wDnSpump", "Comedian", "Ban", "ban.jpg", 53124236, 2132048, 239872, 1729865059],
  ["FeR8VBqNRSUD5NtXAj2n3j1dAHkZHfyDktKuLXD4pump", "jelly-my-jelly", "jellyjelly", "jellyjelly.jpg", 38625710, 3476032, 128172, 1738193365],
  ["ED5nyyWEzpPPiWimP8vYm7sD7TD3LAt3Q3gRTWHzPJBY", "Moo Deng", "MOODENG", "moodeng.jpg", 28236660, 1874503, 86165, 1725989128],
  ["HNg5PYJmtqcmzXrv6S9zP1CDKk5BgDuyFBxbvNApump", "Alchemist AI", "ALCH", null, 27383337, 2040405, 84839, 1732730008],
  ["61V8vBaqAGMpgDQi4JcAwo1dmBGHsyhzodcPqnEVpump", "AI Rig Complex", "arc", "arc.jpg", 27300148, 2481235, 395260, 1733864953],
  ["2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump", "Peanut the Squirrel", "Pnut", "pnut.png", 26201378, 2013496, 103389, 1730384501],
  ["5UUH9RTDiSpq6HKS6bp4NdU9PNJpXRXuiw6ShBTBhgH2", "TROLL", "TROLL", "troll.png", 23582783, 1922652, 309029, 1710100405],
  ["8x5VqbHA8D7NkD52uNuS5nnt3PwA8pLD34ymskeSo2Wn", "zerebro", "ZEREBRO", null, 21280123, 2151537, 207399, 1729835671],
  ["Ce2gx9KGXJ6C9Mp5b5x1sn9Mg87JwEbrQby4Zqo3pump", "NotInEmploymentEducationTraining", "neet", null, 19198665, 1199571, 183028, 1745713921],
  ["Ai66LHZG9MCzg1WKdawwqduVAXpNDUuV8M3uyq5ppump", "Catecoin", "CATE", null, 16966087, 1301400, 243859, 1785083078],
  ["9cRCn9rGT8V2imeM2BaKs13yhMEais3ruM3rPvTGpump", "The Black Bull", "ANSEM", null, 16923503, 726953, 475602, 1781643948],
  ["Dfh5DzRgSvvCFDoYc2ciTkMrbDfRKybA4SoFbPmApump", "Pippin", "pippin", "pippin.jpg", 15475905, 3117876, 408231, 1731183097],
  ["CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump", "Goatseus Maximus", "GOAT", null, 11847747, 1108282, 120737, 1728594508],
  ["AyrQpt5xsVYiN4BqgZdd2tZJAWswT9yLUZmP1jKqpump", "buy instead of getting a job", "jobcoin", null, 11185588, 479806, 28724, 1744667040],
  ["GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump", "Act I : The AI Prophecy", "ACT", null, 9143078, 1184127, 251763, 1729337231],
  ["6AJcP7wuLwmRYLBNbi825wgguaPsWzPBEHcHndpRpump", "Vine Coin", "VINE", null, 8826221, 1436371, 147059, 1737591433],
  ["HgBRWfYxEfvPhtqkaeymCQtHCrKE46qQ43pKe8HCpump", "Bertram The Pomeranian", "Bert", "bert.jpg", 8425764, 692065, 13639, 1727735802],
  ["Df6yfrKC8kZE3KNkrHERKzAetSxbrWeniQfyJY4Jpump", "Just a chill guy", "CHILLGUY", null, 7388370, 930560, 31467, 1728174674],
  ["2j5SaS7xy776qCBpyPQbZjyQSAtKiFgrwjfErthnW2ZM", "Claudia", "CLAUDIA", null, 7250593, 410364, 697832, 1791337023],
  ["DKu9kykSfbN5LBfFXtNNDPaX35o4Fv6vJ9FKk7pZpump", "Ava AI", "AVA", null, 7266834, 970597, 688558, 1731523298],
  ["74SBV4zDXxTRgv1pEMoECskKBkZHc2yGPnc7GYVepump", "swarms", "swarms", null, 8189372, 1265379, 2923111, 1734471360],
  ["Cm6fNnMk7NfzStP9CZpsQA2v3jjzbcYGAxdJySmHpump", "Buttcoin", "Buttcoin", null, 5384265, 491357, 34955, 1767964561],
  ["4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump", "ni hao cat", "mihao", null, 4928312, 290268, 597876, 1792934861],
  ["3B1ijcocM5EDga6XxQ7JLW7weocQPWWjuhBYG8Vepump", "Barking Puppy", "BP", null, 3547861, 322190, 31323, 1768692871],
  ["4nV5gNwwP68zUDat26ySChREqVaQaLudfJBkSgEzpump", "Bobo", "BOBO", null, 3868159, 225683, 20929, 1777922180],
  ["4Cnk9EPnW5ixfLZatCPJjDB1PUtcRpVVgTQukm9epump", "DADDY TATE", "DADDY", null, 3726684, 570747, 37210, 1717964016],
  ["eL5fUxj2J4CiQsmW85k5FG9DvuQjjUoBHoQBi2Kpump", "Unicorn Fart Dust", "UFD", null, 4364026, 747874, 3685, 1734399716],
];
// From the recorded stream: [mint, name, symbol, creator, curve, priceSol, reserveSol, minutesOld]. One has no metadata yet.
const NEW = [
  ["8WjYxTsDnmZiGq2KFodoc466mfzRajstVqfbkcmepump", "Witty Island", "WITISLA", "HVNdtDbHkuq36ujd8vzpyRbAyv5sL1U5w4QtZj8Hh79q", "EDNnrbY6tsRXJFQbMrnHvbecJhuVAAnjyGd3czd3vFsn", 4.299911192417305e-8, 7.204051033, 9],
  ["26KurdEpXu9DoZXiYoiwwewGNrszSWSS32VFCvVhpump", "detected", "detected", "7BKBVk2zfH2hcbXGEeJufPTT3FvYcdf89yHEFpyTBCop", "HZ2H6Bh1jqWqDNse7Ypda68UNaY84gSCaAck7tKnLCme", 2.469130346013445e-8, 0.211141177, 4],
  ["8m7RhzNhvrM696pWf32tHkLRDGxMXA4tXVUGjU9apump", "kirk coin", "doge", "LzrbTNi44tinizzFXJF5cWGX1EaQjRZzEUPEKTukQti", "DzK4aKdHnrsxpyG7QMBeKdX1hrENZ6D6mDYttyak1vsN", 2.8456905753218795e-8, 0.265951104, 3],
  ["Kp7jspvLSZQNeLf4TGNPmCpMwaXURS1az3T2ZJBpump", "Defi prime ", "Depr", "G8hq9XKpCJ2hXdPa9qowSKCEH6KcW6S6aZMBs6iqbCxG", "2YKGc7juq7JP9sDjD7jQPKxcaRczTAzr2MEDQbVJn7H6", 2.80693365439432e-8, 0.059140762, 2],
  ["Cxrn7f6xAuaG8aU8JeBrSkvunEsc2q6hzdDJRgdbpump", null, null, null, null, 1.199864309595428e-7, 32.147914101, 41],
];

// ---------- deterministic randomness ----------
function hash(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
function rng(seed) { return () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
const poisson = (r, l) => { if (l > 30) return Math.max(0, Math.round(l + Math.sqrt(l) * gauss(r))); let k = 0, p = 1; const L = Math.exp(-l); do { k++; p *= r(); } while (p > L); return k - 1; };
const addr = (r) => b58encode(Uint8Array.from({ length: 32 }, () => Math.floor(r() * 256)));
const sigOf = (r) => b58encode(Uint8Array.from({ length: 64 }, () => Math.floor(r() * 256)));
const nowS = () => Math.floor(Date.now() / 1000);
const live = rng(Date.now() >>> 0); // for ticks after load

const coins = new Map();
const profiles = new Map(); // mint → { profile, banner }

function build(now) {
  for (const [mint, name, symbol, image, mcap, liq, vol24, createdAt] of OLD) {
    const r = rng(hash(mint));
    add({ mint, name, symbol, image: image && "/mock/" + image, source: "pumpswap", complete: true, createdAt, endUsd: mcap / 1e9, liqUsd: liq,
      perMin: Math.max(0.04, vol24 / (70 + r() * 200) / 1440), sigma: 0.003 + r() * 0.008, creator: addr(r), curve: addr(r), pool: addr(r),
      updateAuthority: createdAt < 1761955200 ? SHARED : null }, r, now);
  }
  for (const [mint, name, symbol, creator, curve, priceSol, reserveSol, minutes] of NEW) {
    const r = rng(hash(mint));
    add({ mint, name, symbol, image: null, source: "pump", complete: false, createdAt: now - minutes * 60 - Math.floor(r() * 50), endUsd: priceSol * SOL_USD,
      startUsd: LAUNCH_SOL * SOL_USD, liqUsd: reserveSol * 2 * SOL_USD, perMin: 1.5 + reserveSol / 3, sigma: 0.035,
      creator: creator || addr(r), curve: curve || addr(r), pool: null, updateAuthority: null }, r, now);
  }
}

/** One coin with up to 24h of 1-minute candles, walked so the last close is today's price. */
function add(c, r, now) {
  const first = Math.max(c.createdAt, now - 86400);
  const n = Math.max(1, Math.floor((now - first) / 60));
  const steps = [];
  let act = 0, w = 0;
  for (let i = 0; i < n; i++) {
    act = 0.92 * act + 0.35 * gauss(r);
    const a = Math.exp(act);
    const trades = poisson(r, c.perMin * a);
    const ret = trades ? c.sigma * Math.sqrt(a) * gauss(r) * (r() < 0.04 ? 3 : 1) : 0;
    w += ret;
    steps.push({ trades, a, ret, w });
  }
  // new coins start at pump.fun's launch price, so tilt the walk to end exactly at today's price
  const end = Math.log(c.endUsd), start = c.startUsd ? Math.log(c.startUsd) : end - w;
  const tilt = c.startUsd ? (end - start - w) / n : 0;
  let prev = Math.exp(start);
  c.candles = [];
  steps.forEach((s, i) => {
    const close = Math.exp(start + s.w + tilt * (i + 1));
    if (s.trades) {
      const buys = Math.round(s.trades * Math.min(0.9, Math.max(0.1, 0.5 + (Math.log(close / prev) / c.sigma) * 0.12)));
      const hi = Math.max(prev, close) * (1 + Math.abs(gauss(r)) * c.sigma * 0.4), lo = Math.min(prev, close) * (1 - Math.abs(gauss(r)) * c.sigma * 0.4);
      c.candles.push({ t: first + i * 60 - (first % 60), o: prev, h: hi, l: lo, c: close, v: s.trades * (c.liqUsd / 9000 + 40) * Math.exp(gauss(r) * 0.6), buys, sells: s.trades - buys });
    }
    prev = close;
  });
  c.price = prev;
  c.firstPrice = c.candles[0]?.o ?? prev;
  c.wallets = Array.from({ length: 24 }, () => addr(r));
  c.trades = [];
  c.at = now;
  // seed the trade list from the last candles
  for (const k of c.candles.slice(-12)) for (let j = 0; j < Math.min(8, k.buys + k.sells); j++) {
    const side = j < k.buys ? "buy" : "sell", usd = k.v / Math.max(1, k.buys + k.sells), p = k.l + (k.h - k.l) * r();
    c.trades.push({ sig: sigOf(r), t: k.t + Math.floor(r() * 60), side, sol: usd / SOL_USD, tokens: usd / p, priceUsd: p, user: c.wallets[Math.floor(r() * 24)] });
  }
  c.trades.sort((a, b) => a.t - b.t);
  c.trades = c.trades.slice(-50);
  coins.set(c.mint, c);
}

/** Trades since the last call: each one moves the price by its size against the pool and lands in the open minute. */
function advance() {
  const now = nowS();
  for (const c of coins.values()) {
    const dt = now - c.at;
    if (dt <= 0) continue;
    c.at = now;
    const n = Math.min(40, poisson(live, (c.perMin / 60) * dt * Math.exp(gauss(live) * 0.5)));
    const times = Array.from({ length: n }, () => now - Math.floor(live() * dt)).sort((a, b) => a - b);
    for (const t of times) {
      const side = live() < 0.52 ? "buy" : "sell";
      const usd = (c.liqUsd / 9000 + 40) * Math.exp(gauss(live) * 0.8);
      const move = Math.min(0.25, (usd / Math.max(50, c.liqUsd)) * 2 + c.sigma * 0.15 * Math.abs(gauss(live)));
      const before = c.price;
      c.price *= Math.exp(side === "buy" ? move : -move);
      if (!c.complete) c.liqUsd = Math.max(5, c.liqUsd + (side === "buy" ? usd : -usd) * 2);
      const bucket = t - (t % 60);
      let k = c.candles[c.candles.length - 1];
      if (!k || k.t < bucket) c.candles.push((k = { t: bucket, o: before, h: before, l: before, c: before, v: 0, buys: 0, sells: 0 }));
      k.h = Math.max(k.h, c.price); k.l = Math.min(k.l, c.price); k.c = c.price; k.v += usd; k[side === "buy" ? "buys" : "sells"]++;
      c.trades.push({ sig: sigOf(live), t, side, sol: usd / SOL_USD, tokens: usd / c.price, priceUsd: c.price, user: c.wallets[Math.floor(live() * 24)] });
    }
    if (c.trades.length > 50) c.trades.splice(0, c.trades.length - 50);
    while (c.candles.length && c.candles[0].t < now - 86400) c.candles.shift();
  }
}

// ---------- summaries, the way src/indexer.js builds them ----------
function summary(c, now) {
  const change = {}, vol = {}, txns = {};
  for (const [k, secs] of Object.entries(WINDOWS)) {
    let v = 0, buys = 0, sells = 0, ref = null;
    for (let i = c.candles.length - 1; i >= 0; i--) {
      const x = c.candles[i];
      if (x.t < now - secs) { ref = x.c; break; }
      v += x.v; buys += x.buys; sells += x.sells;
    }
    if (ref == null) ref = c.createdAt > now - secs ? c.firstPrice : c.candles[0]?.o ?? null; // history starts 24h back
    change[k] = ref ? (c.price / ref - 1) * 100 : null;
    vol[k] = v; txns[k] = { buys, sells };
  }
  const rs = { vol1h: Math.round((vol.h1 / SOL_USD) * 1e9), buys1h: txns.h1.buys, sells1h: txns.h1.sells, liq: Math.round((c.liqUsd / 2 / SOL_USD) * 1e9) };
  const listed = rs.liq >= 1e9 && rs.buys1h + rs.sells1h >= 20 && rs.buys1h >= 5;
  return {
    mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, source: c.source, complete: c.complete, createdAt: c.createdAt,
    priceUsd: c.price, priceSol: c.price / SOL_USD, mcapUsd: c.price * 1e9, liqUsd: c.liqUsd, change, vol, txns,
    score: listed ? Math.floor(Math.sqrt(rs.vol1h)) * Math.min(rs.buys1h + rs.sells1h, 2000) : 0, listed, profile: profiles.has(c.mint),
  };
}

function list(tab, win, limit, offset) {
  const now = nowS();
  let rows = [...coins.values()].map((c) => summary(c, now));
  if (tab === "trending") rows = rows.filter((r) => r.listed).sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
  else if (tab === "new") rows.sort((a, b) => b.createdAt - a.createdAt || (a.mint < b.mint ? -1 : 1));
  else if (tab === "volume") rows.sort((a, b) => b.vol[win] - a.vol[win]);
  else rows = rows.filter((r) => r.listed && r.change[win] != null).sort((a, b) => b.change[win] - a.change[win]);
  return { coins: rows.slice(offset, offset + limit), total: rows.length, solUsd: SOL_USD, updatedAt: now };
}

function coinDetail(mint) {
  const c = coins.get(mint);
  if (!c) throw new ApiError(404, "We haven't seen this coin trade yet.");
  const now = nowS(), p = profiles.get(mint)?.profile || null, flags = [];
  if (c.updateAuthority && c.source !== "pump") flags.push({ id: "mutableMetadata", level: "info", text: "Name and image can still be changed by the update authority." });
  if (!p) flags.push({ id: "noProfile", level: "info", text: "No signed profile yet." });
  if (c.createdAt > now - 3600) flags.push({ id: "new", level: "info", text: "Created less than an hour ago." });
  return {
    coin: { ...summary(c, now), decimals: 6, supply: 1e15, creator: c.creator, origCreator: null, updateAuthority: c.updateAuthority, mintAuthority: null, freezeAuthority: null, pool: c.pool, curve: c.curve, reservesSol: c.liqUsd / 2 / SOL_USD },
    profile: p, flags,
  };
}

function candles(mint, res, from) {
  const c = coins.get(mint);
  if (!c) return { candles: [] };
  const step = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600 }[res] || 60;
  const out = [];
  for (const k of c.candles) {
    if (k.t < (Number(from) || 0) - step) continue;
    const t = k.t - (k.t % step), last = out[out.length - 1];
    if (last && last.t === t) { last.h = Math.max(last.h, k.h); last.l = Math.min(last.l, k.l); last.c = k.c; last.v += k.v; last.buys += k.buys; last.sells += k.sells; }
    else out.push({ ...k, t });
  }
  return { candles: out.filter((k) => k.t >= (Number(from) || 0)) };
}

// ---------- profiles: same checks as src/profile.js ----------
const HOSTS = { x: ["x.com", "twitter.com"], telegram: ["t.me"], discord: ["discord.gg", "discord.com"] };
function checkFields(f) {
  if (!f || typeof f !== "object") return "fields must be an object";
  const out = {};
  for (const k of FIELD_KEYS) { if (typeof (f[k] ?? "") !== "string") return `${k} must be text`; out[k] = (f[k] ?? "").trim(); }
  if ([...out.description].length > 500) return "description must be 500 characters or fewer";
  if (/<[A-Za-z]/.test(out.description)) return "description must be plain text, no HTML";
  for (const k of ["website", "x", "telegram", "discord"]) {
    if (!out[k]) continue;
    let u; try { u = new URL(out[k]); } catch { return `${k} is not a valid link`; }
    if (u.protocol !== "https:") return `${k} must be an https link`;
    if (HOSTS[k] && !HOSTS[k].includes(u.hostname.toLowerCase())) return `${k} must be a link on ${HOSTS[k].join(" or ")}`;
  }
  return out;
}

async function saveProfile(body) {
  const c = coins.get(body?.mint);
  if (!c) throw new ApiError(404, "We haven't seen this coin trade yet. Listing is automatic once it trades on pump.fun or PumpSwap.");
  const fields = checkFields(body.fields);
  if (typeof fields === "string") throw new ApiError(400, fields);
  let banner = null, bannerHash = null;
  if (body.banner != null) {
    banner = b64decode(body.banner);
    if (banner.length > 1024 * 1024) throw new ApiError(400, "banner must be 1 MB or less");
    bannerHash = await sha256Hex(banner);
  }
  const message = profileMessage({ mint: c.mint, signer: body.signer, issued: body.issued, fieldsHash: await fieldsHash(fields), bannerHash });
  const ok = await ed25519Verify(body.signer, b64decode(body.signature || ""), message);
  if (ok !== true) throw new ApiError(400, "signature does not match this update");
  const roles = [["creator", c.creator], ["updateAuthority", c.updateAuthority]].filter(([, a]) => a && a !== SHARED);
  const role = roles.find(([, a]) => a === body.signer)?.[0];
  if (!role) throw new ApiError(403, "this wallet is not an authority of this coin");
  const prev = profiles.get(c.mint)?.profile.issued || 0, now = nowS();
  if (!(body.issued > prev && body.issued <= now + 60 && body.issued + 600 >= now)) throw new ApiError(403, "this update is stale, replayed or from the future; sign a fresh one");
  const profile = { mint: c.mint, signer: body.signer, issued: body.issued, fields, bannerSha256: bannerHash, message, signature: body.signature, role };
  profiles.set(c.mint, { profile, banner });
  return profile;
}

/** Two sample profiles, signed in this browser by a key made for the demo (so "Check it" really checks). */
async function sampleProfiles() {
  let keys;
  try { keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); } catch { return; }
  const signer = b58encode(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  const make = async (mint, fields, banner) => {
    const c = coins.get(mint);
    c.creator = signer;
    const issued = nowS() - 3600 * 5;
    const bannerHash = banner ? await sha256Hex(banner) : null;
    const message = profileMessage({ mint, signer, issued, fieldsHash: await fieldsHash(fields), bannerHash });
    const signature = b64encode(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, keys.privateKey, new TextEncoder().encode(message))));
    profiles.set(mint, { profile: { mint, signer, issued, fields, bannerSha256: bannerHash, message, signature, role: "creator" }, banner });
  };
  const note = "Sample profile. On the live site this text, the links and the banner are whatever the coin's creator signed.";
  await make("9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", { description: note, website: "", x: "https://x.com/fartcoinofsol", telegram: "", discord: "" }, await sampleBanner("/mock/fartcoin.jpg"));
  await make("61V8vBaqAGMpgDQi4JcAwo1dmBGHsyhzodcPqnEVpump", { description: note, website: "", x: "", telegram: "", discord: "" }, null);
}

async function sampleBanner(src) {
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const cv = document.createElement("canvas");
    cv.width = 1500; cv.height = 500;
    const g = cv.getContext("2d");
    g.filter = "blur(36px) saturate(1.3)";
    g.drawImage(img, -150, -600, 1800, 1800);
    g.filter = "none";
    g.fillStyle = "rgba(12,12,14,.25)";
    g.fillRect(0, 0, 1500, 500);
    g.save(); g.beginPath(); g.arc(750, 250, 150, 0, Math.PI * 2); g.clip(); g.drawImage(img, 600, 100, 300, 300); g.restore();
    const blob = await new Promise((res) => cv.toBlob(res, "image/webp", 0.82));
    return new Uint8Array(await blob.arrayBuffer());
  } catch { return null; }
}

// ---------- the API ----------
let ready;
export const start = () => (ready ||= (async () => { build(nowS()); await sampleProfiles(); })());

export async function api(path, init = {}) {
  await start();
  advance();
  const u = new URL(path, location.origin), q = u.searchParams;
  const p = u.pathname.split("/").filter(Boolean).slice(1);
  await new Promise((res) => setTimeout(res, 60 + Math.random() * 120)); // a little latency, so loading states are seen
  if ((init.method || "GET") === "POST") {
    if (p[0] === "profile" && p.length === 1) return saveProfile(JSON.parse(init.body));
    throw new ApiError(405, "Method not allowed.");
  }
  if (["coin", "candles", "trades", "profile"].includes(p[0]) && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p[1] || "")) throw new ApiError(400, "That isn't a Solana address.");
  switch (p[0]) {
    case "health": return { connected: false, lastEventAt: 0, lagSec: null, eventsPerMin: 0, coinsTracked: coins.size, startedAt: nowS(), solUsd: SOL_USD, dropped: {} };
    case "coins": {
      const tab = ["trending", "new", "volume", "gainers"].includes(q.get("tab")) ? q.get("tab") : "trending";
      const win = WINDOWS[q.get("window")] ? q.get("window") : "h24";
      return list(tab, win, Math.min(100, Number(q.get("limit")) || 50), Math.max(0, Number(q.get("offset")) || 0));
    }
    case "search": {
      const s = (q.get("q") || "").trim().toLowerCase();
      if (!s) return { coins: [] };
      const now = nowS();
      return { coins: [...coins.values()].filter((c) => c.mint.toLowerCase() === s || (c.symbol || "").toLowerCase().startsWith(s) || (c.name || "").toLowerCase().startsWith(s))
        .map((c) => summary(c, now)).sort((a, b) => b.vol.h24 - a.vol.h24).slice(0, 20) };
    }
    case "coin": return coinDetail(p[1]);
    case "candles": return candles(p[1], q.get("res"), q.get("from"));
    case "trades": return { trades: (coins.get(p[1])?.trades || []).slice().reverse() };
    case "profile": {
      const entry = profiles.get(p[1]);
      if (p[2] === "banner") { if (!entry?.banner) throw new ApiError(404, "No banner."); return entry.banner; }
      if (!entry) throw new ApiError(404, "No profile yet.");
      return entry.profile;
    }
    case "profiles.json": return { profiles: [...profiles.values()].map((e) => e.profile) };
  }
  throw new ApiError(404, "Not found.");
}
