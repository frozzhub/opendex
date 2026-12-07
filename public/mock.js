// Sample data for opendex, used only on localhost when the live API isn't answering, or with ?mock=1 (common.js shows a
// "Sample data" bar whenever it is in use). The coins are real: the established ones are well-known pump.fun coins with
// their 30 Nov 2026 market caps; the curve coins traded in the recorded stream (test/fixtures/stream.json, 7 Dec 2026),
// with the curve progress and price decoded from it, names from DexScreener's public API. Every later price, trade,
// wallet, holder, signature and profile is simulated. Shapes follow docs/API.md (v1.1, with its Clarifications).
import { ApiError, b58encode, b64encode, b64decode, fieldsHash, profileMessage, sha256Hex, ed25519Verify, FIELD_KEYS } from "/js/common.js";

const SOL_USD = 61.85; // the preview's /api/health on 7 Dec 2026
const SHARED = "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM"; // pump.fun's shared metadata authority, src/rules.js
const K_CURVE = 30 * 1.073e9; // pump.fun curve: virtual SOL × virtual tokens at launch
const CURVE_TOK = 793.1e6; // real tokens on the curve at launch (whole tokens)
const VTOK_END = 1.073e9 - CURVE_TOK; // virtual tokens left when the curve completes
const LAUNCH_SOL = K_CURVE / 1.073e9 / 1.073e9; // 2.7959e-8 SOL a token
const GRAD_SOL = K_CURVE / VTOK_END / VTOK_END; // the price that empties the curve
const WINDOWS = { m5: 300, h1: 3600, h6: 21600, h24: 86400 };
const MAKERS_WINDOW = 4 * 3600; // like an indexer under load: makers for h6 and h24 are null
const STREAM_T = 1796623183; // the recorded stream's last event
const HISTORY = 25 * 3600; // candles kept, so 24h changes have a price from before the window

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

// From the recorded stream: [mint, name, symbol, creator, priceSol, createdAt]. createdAt is DexScreener's pairCreatedAt,
// or the CreateEvent's time; ages keep their distance from the stream's end. Names are kept exactly as their creators
// wrote them (long ones, "$" in a ticker, a space in a ticker), so the UI is tested on real input.
const CURVE = [
  ["7Py3J8MmTZ1KqFAWDrdpwigw9wnn8JDzoSurXv7dpump", "SOLmas", "SOLmas", "AsTnswknTeohd84H6hStM17q7iYMp1fc6zQyp7AfUAYN", 3.280212270407004e-7, 1796621380],
  ["Cxrn7f6xAuaG8aU8JeBrSkvunEsc2q6hzdDJRgdbpump", "Tata", "Tata", "8VNqNkUpXwuzMhSmzb267uFws9swhpWoCn5K8YdgjCyd", 1.199864309595428e-7, 1796623045],
  ["CsgY61AaPJ7fSY9NtuLtDHHe4tUZgVnM1B8qTquCpump", "RECURIX", "RECURIX", "Bt9gwRGHQrgkhX1xeV7LMeRgBPyBoyTgzNxQBgy8ZnUV", 1.18718678762388e-7, 1796621796],
  ["AWRoqCfEsg8ddEtNgxJG1vqhgwF1uSbb84r9GdUNpump", "The Maxxxing God", "CLAV", "FGxCJyPvoEapbYS4EN6vvzbtSE1KazEoEsUTtPvRg1Dd", 1.1064192918134629e-7, 1796622940],
  ["8164TiCwvDrnjRwovBaK92QHcVqEbwkXSoNDJbujJbcZ", "Smirk Cat", "SMIRKCAT", "E9n73dr7LXgDg9c8swyrC5ceEvM5XxMZ6Mp2443UwnK5", 1.0709990677454646e-7, 1796304419],
  ["24gZCcHgLELkN5WQjxjBpMYcUKpBeUQZrUjJR93Rpump", "Next DEX", "Next", "58L7sCVmFB4nUvmS9GU37DWaJYdEGCagtATqWx1f6fDp", 8.689834753424134e-8, 1796623168],
  ["GV1kTvV6gv8kxRzj8okRPWZ7E9jZ63wHDGo9JNNopump", "Mayhem Farmer", "TRUST", "3ekX3FqtR6yhohn3MGhnMQFX4R9mpeVAjNonbnzhgUNn", 6.980491051047744e-8, 1796623024],
  ["QWGrxtHshT5qxoRWv7i7DSn7NZaYvLHKQbKFwxDpump", "Herdict", "HERDICT", "8Mhz6jz3o11LduRJJBP1tMaE243kraGVUjAjvmKkz2nB", 4.791788597507059e-8, 1796623152],
  ["8WjYxTsDnmZiGq2KFodoc466mfzRajstVqfbkcmepump", "Witty Island", "WITISLA", "HVNdtDbHkuq36ujd8vzpyRbAyv5sL1U5w4QtZj8Hh79q", 4.299911192417305e-8, 1796622640],
  ["Gs16HYZG75c8r5JXfCibRXwpJVhuvBk7Ej3DNWH5pump", "Feral Specter", "FERSPE", "2YQQEF2jMpzRtf9U4MxGtM7Pgg9oEDMVJxqiukAFCCwV", 4.6e-8, 1796623046],
  ["6ojfpFxARgDbjKuC8wRkifeTpkhkyUyAXqMQWdNFS8r2", "Dormicecoin", "Dormice", "3SSHdT2rTawj22GWgkDzabuuKqQQoWRkfKEZaB78jeQM", 3.7351603081219334e-8, 1796623004],
  ["F74yi531WonDFQRHHBkQbEYvP1MpuvYM8hKVb9CFpump", "Offical Trench Thesis", "thesis", "4Zbc1UowesMvtekJa3MFzRDgpm2bfx3TCGw8vftNipDn", 3.9e-8, 1796621006],
  ["ESD5r2DiKdZV7meB5nJz4aEBaEkvxUw5GZQ43NUjpump", "QTruth", "QTruth AI", "6VcgH1SLdsSBWGwyRygV7w5BGSrfiR1vdWSKDFgiAn4G", 3.6e-8, 1796623127],
  ["F5bkwQbsBrNGftLEDhYkUAonbnRLbjzfDRvUP3APpump", "GTAAAA66666666666666666", "GT$$$$$AA", "3tyLyij7ijTshnFYg4HbcgoYQfFMzh59CJSG511yexHj", 3.401646719110385e-8, 1796623173],
  ["CpkQmpNA9dSvW8xdCzoh1TT8FaKa7F3E3fsSgmKSpump", "Smirk Cat", "SMIRKCAT", "BNwJ9TSLwRJrpH8wPZoHSWhQKdrgSwP9H1z4MGvyPt8y", 2.9400895447854105e-8, 1796622434],
  ["6bgqD91HyuHf286oXzQvSwu8xjjtjUjrvsK4Zuwpump", "Nipi, Oona, Imac & Charlie", "Otters", "GCVPTdqiZqF7chFfjMk7CizKw5RReyn87GABUoq39iS4", 2.8547083673380163e-8, 1796622153],
  ["B3hf9monu6RJb4Egyec3R8Zs5LAPZBEhAv6cC1thpump", "goku coin", "sol", "4FXjhrKUPBqiNdXKsE9CyzUjFVZMW9CQypsz1pe8zjyo", 2.8252948887445775e-8, 1796623150],
  ["B3uAksQnJXcaDVERtGboojDLAB1YXWG3TvWHM8Tqpump", "FreakHouse", "FHC", "8D1JxDj6bHaKsDUnw2tbeumRwiBDoMpSG4NVF8Mfq1WZ", 2.82e-8, 1796623145],
  ["8m7RhzNhvrM696pWf32tHkLRDGxMXA4tXVUGjU9apump", "kirk coin", "doge", "LzrbTNi44tinizzFXJF5cWGX1EaQjRZzEUPEKTukQti", 2.8456905753218795e-8, 1796623000],
  ["26KurdEpXu9DoZXiYoiwwewGNrszSWSS32VFCvVhpump", "detected", "detected", "7BKBVk2zfH2hcbXGEeJufPTT3FvYcdf89yHEFpyTBCop", 2.469130346013445e-8, 1796622940],
  ["Kp7jspvLSZQNeLf4TGNPmCpMwaXURS1az3T2ZJBpump", "Defi prime ", "Depr", "G8hq9XKpCJ2hXdPa9qowSKCEH6KcW6S6aZMBs6iqbCxG", 2.80693365439432e-8, 1796623180],
  ["BrAFkfsYYBKuL7NxSaS6H4NhrFmY9wvfv3742xcnpump", "Humble Marble", "HUMMARB", "3ovkSNPqrV1zUzxgpg7jrquZhxbNSfAPMVuXm6APmsi6", 2.8047911940617044e-8, 1796623181],
  ["kszaPe7fNnW1B6QbxA7z6Jh1bDRBGoi68knAfKupump", "A Meme Cat", "AMC", "Ap24mL8N4mYGD6LfKLopiCXjfKcJMaytP4h2bNZCXBXr", 2.8e-8, 1796623182],
  ["Ee8UR4vGsc6UUKPx2QsMt1Q93jtgesx4GbhQREUUZA6u", "Lakers", "LOCT", "GWuVyU9k4s4mGmRvmtYwy114QTS84qRvKkDYkKu4Lvrm", 2.796376703818855e-8, 1796615486],
];
// The youngest few launch a little after the page loads, so New and Pulse show coins arriving.
const LATE = { BrAFkfsYYBKuL7NxSaS6H4NhrFmY9wvfv3742xcnpump: 25, kszaPe7fNnW1B6QbxA7z6Jh1bDRBGoi68knAfKupump: 60, Kp7jspvLSZQNeLf4TGNPmCpMwaXURS1az3T2ZJBpump: 110 };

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

// pump.fun curve, in SOL per whole token: progress and real SOL in the curve follow from the price alone
const vTokAt = (p) => Math.sqrt(K_CURVE / p);
const curvePctAt = (p) => Math.min(100, Math.max(0, 100 * (1 - (vTokAt(p) - VTOK_END) / CURVE_TOK)));
const curveSolAt = (p) => Math.max(0, p * vTokAt(p) - 30);

function build(now) {
  for (const [mint, name, symbol, image, mcap, liq, vol24, createdAt] of OLD) {
    const r = rng(hash(mint));
    add({ mint, name, symbol, image: image && "/mock/" + image, source: "pumpswap", complete: true, completedAt: null, createdAt, endUsd: mcap / 1e9, liqUsd: liq,
      perMin: Math.max(0.04, vol24 / (70 + r() * 200) / 1440), sigma: 0.003 + r() * 0.008, creator: addr(r), curve: addr(r), pool: addr(r),
      updateAuthority: createdAt < 1761955200 ? SHARED : null }, r, now);
  }
  for (const [mint, name, symbol, creator, priceSol, created] of CURVE) {
    const r = rng(hash(mint));
    const late = LATE[mint];
    const createdAt = late ? now + late : now - (STREAM_T - created) - 90;
    add({ mint, name, symbol, image: null, source: "pump", complete: false, completedAt: null, createdAt, endUsd: priceSol * SOL_USD, startUsd: LAUNCH_SOL * SOL_USD,
      liqUsd: curveSolAt(priceSol) * 2 * SOL_USD, perMin: 0.6 + curvePctAt(priceSol) / 9, sigma: 0.03, creator, curve: addr(r), pool: null, updateAuthority: null, devSells: r() < 0.45 }, r, now);
  }
}

/** One coin with up to 24h of 1-minute candles, walked so the last close is today's price, plus its wallets and trades. */
function add(c, r, now) {
  c.r = r;
  c.w = new Map(); // wallet → { first, lastBuy, lastSell, buys, sells, bSol, sSol, bTok, sTok }
  c.pool_ = []; // wallets that trade this coin, the busiest first
  c.poolSize = Math.round(Math.min(600, Math.max(40, c.perMin * 30)));
  c.trades = [];
  c.candles = [];
  c.at = Math.max(now, c.createdAt);
  if (c.createdAt > now) { // not launched yet
    c.price = c.startUsd;
    c.firstPrice = c.price;
    coins.set(c.mint, c);
    return;
  }
  const first = Math.max(c.createdAt, now - HISTORY);
  const n = Math.max(1, Math.floor((now - first) / 60));
  const steps = [];
  let act = 0, w = 0;
  for (let i = 0; i < n; i++) {
    act = 0.92 * act + 0.35 * gauss(r);
    const a = Math.exp(act);
    const trades = poisson(r, c.perMin * a);
    const ret = trades ? c.sigma * Math.sqrt(a) * gauss(r) * (r() < 0.04 ? 3 : 1) : 0;
    w += ret;
    steps.push({ trades, ret, w });
  }
  // curve coins start at pump.fun's launch price, so tilt the walk to end exactly at today's price
  const end = Math.log(c.endUsd), start = c.startUsd ? Math.log(c.startUsd) : end - w;
  const tilt = c.startUsd ? (end - start - w) / n : 0;
  let prev = Math.exp(start);
  steps.forEach((s, i) => {
    const close = Math.exp(start + s.w + tilt * (i + 1));
    if (s.trades) {
      const buys = Math.round(s.trades * Math.min(0.9, Math.max(0.1, 0.5 + (Math.log(close / prev) / c.sigma) * 0.12)));
      const hi = Math.max(prev, close) * (1 + Math.abs(gauss(r)) * c.sigma * 0.4), lo = Math.min(prev, close) * (1 - Math.abs(gauss(r)) * c.sigma * 0.4);
      const v = s.trades * (c.liqUsd / 9000 + 40) * Math.exp(gauss(r) * 0.6);
      c.candles.push({ t: first + i * 60 - (first % 60), o: prev, h: hi, l: lo, c: close, v, bv: v * (buys / s.trades) * (0.8 + r() * 0.4), buys, sells: s.trades - buys });
    }
    prev = close;
  });
  c.price = prev;
  c.firstPrice = c.candles[0]?.o ?? prev;
  // wallet activity over the span wallet stats cover, and the last 50 trades
  const from = now - MAKERS_WINDOW;
  for (const k of c.candles) {
    if (k.t < from) continue;
    const per = k.v / Math.max(1, k.buys + k.sells);
    for (let j = 0; j < k.buys + k.sells; j++) {
      const side = j < k.buys ? "buy" : "sell", p = k.l + (k.h - k.l) * r(), t = k.t + Math.floor(r() * 60);
      record(c, pick(c, r), side, per * Math.exp(gauss(r) * 0.7), p, t, r, k.t >= now - 900);
    }
  }
  if (c.source === "pump") devActivity(c, r, now);
  c.trades.sort((a, b) => a.t - b.t);
  c.trades = c.trades.slice(-50);
  coins.set(c.mint, c);
}

/** The creator's own trades: a buy at launch, and on some coins a sell later, so dev markers and the devSold flag show. */
function devActivity(c, r, now) {
  const buySol = 0.4 + r() * 1.6, p0 = c.firstPrice;
  record(c, c.creator, "buy", buySol * SOL_USD, p0, Math.max(c.createdAt, now - MAKERS_WINDOW + 5), r, true);
  if (c.devSells && now - c.createdAt > 300) {
    const e = c.w.get(c.creator), t = now - Math.floor(r() * Math.min(900, now - c.createdAt - 60)) - 30;
    const share = 0.25 + r() * 0.75, tokens = e.bTok * share;
    record(c, c.creator, "sell", tokens * c.price, c.price, t, r, true);
  }
}

/** A wallet for the next trade: a few busy wallets do most of the trading, like bots and regulars. */
function pick(c, r) {
  const i = Math.floor(c.poolSize * r() ** 2.4);
  return (c.pool_[i] ||= addr(rng(hash(c.mint) + i * 7919)));
}

function record(c, user, side, usd, priceUsd, t, r, keep) {
  const sol = usd / SOL_USD, tokens = usd / priceUsd;
  let e = c.w.get(user);
  if (!e) c.w.set(user, (e = { first: t, lastBuy: 0, lastSell: 0, buys: 0, sells: 0, bSol: 0, sSol: 0, bTok: 0, sTok: 0 }));
  if (side === "buy") { e.buys++; e.bSol += sol; e.bTok += tokens; e.lastBuy = Math.max(e.lastBuy, t); }
  else { e.sells++; e.sSol += sol; e.sTok += tokens; e.lastSell = Math.max(e.lastSell, t); }
  e.first = Math.min(e.first, t);
  if (keep) c.trades.push({ sig: sigOf(r), t, side, sol, tokens, priceUsd, user });
}

/** Trades since the last call: each one moves the price by its size against the pool and lands in the open minute. */
function advance() {
  const now = nowS();
  for (const c of coins.values()) {
    if (c.createdAt > now) continue;
    const dt = now - c.at;
    if (dt <= 0) continue;
    c.at = now;
    if (!c.launched && c.source === "pump" && !c.candles.length) { // a coin that just launched: the creator buys first
      c.launched = true;
      devActivity(c, live, c.createdAt);
    }
    const n = Math.min(40, poisson(live, (c.perMin / 60) * dt * Math.exp(gauss(live) * 0.5)));
    const times = Array.from({ length: n }, () => now - Math.floor(live() * dt)).sort((a, b) => a - b);
    for (const t of times) {
      const side = live() < 0.53 ? "buy" : "sell";
      const usd = (c.liqUsd / 9000 + 40) * Math.exp(gauss(live) * 0.8);
      const move = Math.min(0.25, (usd / Math.max(50, c.liqUsd)) * 2 + c.sigma * 0.15 * Math.abs(gauss(live)));
      const before = c.price;
      c.price *= Math.exp(side === "buy" ? move : -move);
      if (c.source === "pump" && !c.complete) {
        const p = c.price / SOL_USD;
        if (p >= GRAD_SOL) { // the curve is empty: the coin graduates to a PumpSwap pool
          c.price = GRAD_SOL * SOL_USD;
          c.complete = true;
          c.completedAt = t;
          c.pool = addr(live);
          c.liqUsd = 79 * 2 * SOL_USD;
        } else c.liqUsd = Math.max(1, curveSolAt(p) * 2 * SOL_USD);
      }
      const bucket = t - (t % 60);
      let k = c.candles[c.candles.length - 1];
      if (!k || k.t < bucket) c.candles.push((k = { t: bucket, o: before, h: before, l: before, c: before, v: 0, bv: 0, buys: 0, sells: 0 }));
      k.h = Math.max(k.h, c.price); k.l = Math.min(k.l, c.price); k.c = c.price; k.v += usd; k[side === "buy" ? "buys" : "sells"]++;
      if (side === "buy") k.bv += usd;
      record(c, pick(c, live), side, usd, c.price, t, live, true);
    }
    if (c.trades.length > 50) c.trades.splice(0, c.trades.length - 50);
    while (c.candles.length && c.candles[0].t < now - HISTORY) c.candles.shift();
  }
}

// ---------- summaries, the way src/indexer.js builds them ----------
function counts(c, now) {
  const out = {};
  for (const [k, secs] of Object.entries(WINDOWS)) {
    if (secs > MAKERS_WINDOW) { out[k] = { makers: null, buyers: null, sellers: null }; continue; }
    let makers = 0, buyers = 0, sellers = 0;
    for (const e of c.w.values()) {
      const b = e.lastBuy >= now - secs, s = e.lastSell >= now - secs;
      makers += b || s; buyers += b; sellers += s;
    }
    out[k] = { makers, buyers, sellers };
  }
  return out;
}

function windows(c, now) {
  const change = {}, vol = {}, txns = {}, buyVol = {}, sellVol = {};
  for (const [k, secs] of Object.entries(WINDOWS)) {
    let v = 0, bv = 0, buys = 0, sells = 0, ref = null;
    for (let i = c.candles.length - 1; i >= 0; i--) {
      const x = c.candles[i];
      if (x.t < now - secs) { ref = x.c; break; }
      v += x.v; bv += x.bv; buys += x.buys; sells += x.sells;
    }
    if (ref == null) ref = c.createdAt > now - secs ? c.firstPrice : null; // no earlier price: no change
    change[k] = ref ? (c.price / ref - 1) * 100 : null;
    vol[k] = v; buyVol[k] = bv; sellVol[k] = v - bv; txns[k] = { buys, sells };
  }
  return { change, vol, txns, buyVol, sellVol };
}

/** Up to 24 hourly closes, oldest first, then the live price. */
function spark(c, now) {
  const out = [];
  let i = 0;
  for (let h = 23; h >= 1; h--) {
    const at = now - h * 3600;
    if (c.createdAt > at) continue;
    while (i < c.candles.length && c.candles[i].t <= at) i++;
    if (i > 0) out.push(c.candles[i - 1].c);
  }
  if (out.length || c.candles.length) out.push(c.price);
  return out;
}

function summary(c, now) {
  const { change, vol, txns } = windows(c, now);
  const rs = { vol1h: Math.round((vol.h1 / SOL_USD) * 1e9), buys1h: txns.h1.buys, sells1h: txns.h1.sells, liq: Math.round((c.liqUsd / 2 / SOL_USD) * 1e9) };
  const listed = rs.liq >= 1e9 && rs.buys1h + rs.sells1h >= 20 && rs.buys1h >= 5;
  const makers = Object.fromEntries(Object.entries(counts(c, now)).map(([k, v]) => [k, v.makers]));
  const s = {
    mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, source: c.source, complete: c.complete, createdAt: c.createdAt,
    priceUsd: c.price, priceSol: c.price / SOL_USD, mcapUsd: c.price * 1e9, liqUsd: c.liqUsd, change, vol, txns,
    score: listed ? Math.floor(Math.sqrt(rs.vol1h)) * Math.min(rs.buys1h + rs.sells1h, 2000) : 0, listed, profile: profiles.has(c.mint),
    makers, curvePct: c.complete ? 100 : c.source === "pump" ? curvePctAt(c.price / SOL_USD) : null, spark: spark(c, now),
  };
  if (c.complete && c.completedAt) s.completedAt = c.completedAt;
  return s;
}

const launched = (now) => [...coins.values()].filter((c) => c.createdAt <= now);

function list(tab, win, limit, offset, f) {
  const now = nowS();
  let rows = launched(now).map((c) => summary(c, now));
  const byMint = (a, b) => (a.mint < b.mint ? -1 : 1);
  if (tab === "trending") rows = rows.filter((r) => r.listed).sort((a, b) => b.score - a.score || byMint(a, b));
  else if (tab === "new") rows.sort((a, b) => b.createdAt - a.createdAt || byMint(a, b));
  else if (tab === "volume") rows.sort((a, b) => b.vol[win] - a.vol[win]);
  else if (tab === "gainers") rows = rows.filter((r) => r.listed && r.change[win] != null).sort((a, b) => b.change[win] - a.change[win]);
  else if (tab === "graduating") rows = rows.filter((r) => !r.complete && r.source === "pump" && r.curvePct != null).sort((a, b) => b.curvePct - a.curvePct || byMint(a, b));
  else if (tab === "graduated") rows = rows.filter((r) => r.complete).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0) || byMint(a, b));
  const has = (x) => x != null;
  rows = rows.filter((r) => {
    if ((has(f.minLiq) && !(r.liqUsd >= f.minLiq)) || (has(f.maxLiq) && !(r.liqUsd <= f.maxLiq))) return false;
    if ((has(f.minMcap) && !(r.mcapUsd >= f.minMcap)) || (has(f.maxMcap) && !(r.mcapUsd <= f.maxMcap))) return false;
    if (has(f.minVol) && !(r.vol[win] >= f.minVol)) return false;
    if (has(f.minTxns) && !(r.txns[win].buys + r.txns[win].sells >= f.minTxns)) return false;
    if (has(f.minAge) || has(f.maxAge)) {
      const h = (now - r.createdAt) / 3600;
      if ((has(f.minAge) && !(h >= f.minAge)) || (has(f.maxAge) && !(h <= f.maxAge))) return false;
    }
    if (f.profile && !r.profile) return false;
    if (f.venue && (f.venue === "curve") !== (r.source === "pump" && !r.complete)) return false;
    return true;
  });
  return { coins: rows.slice(offset, offset + limit), total: rows.length, solUsd: SOL_USD, updatedAt: now };
}

function filtersOf(q) { // same parsing as filters() in src/index.js
  const f = {};
  for (const k of ["minLiq", "maxLiq", "minMcap", "maxMcap", "minVol", "minTxns", "minAge", "maxAge"]) {
    const raw = q.get(k), n = raw === null || raw.trim() === "" ? NaN : Number(raw);
    if (Number.isFinite(n)) f[k] = Math.min(1e15, Math.max(0, n));
  }
  if (q.get("profile") === "1") f.profile = true;
  if (q.get("venue") === "curve" || q.get("venue") === "amm") f.venue = q.get("venue");
  return f;
}

function coinDetail(mint) {
  const c = coins.get(mint);
  const now = nowS();
  if (!c || c.createdAt > now) throw new ApiError(404, "We haven't seen this coin trade yet.");
  const p = profiles.get(mint)?.profile || null, flags = [];
  if (c.updateAuthority && c.source !== "pump") flags.push({ id: "mutableMetadata", level: "info", text: "Name and image can still be changed by the update authority." });
  if (!p) flags.push({ id: "noProfile", level: "info", text: "No signed profile yet." });
  if (c.createdAt > now - 3600) flags.push({ id: "new", level: "info", text: "Created less than an hour ago." });
  const dev = c.w.get(c.creator);
  if (dev?.sells) flags.push({ id: "devSold", level: "warn", text: `The creator has sold ${dev.bTok > 0 ? Math.min(100, Math.round((dev.sTok / dev.bTok) * 100)) : 100}% of what they bought in the time we've watched.` });
  const { buyVol, sellVol, txns } = windows(c, now), n = counts(c, now);
  const stats = Object.fromEntries(Object.keys(WINDOWS).map((k) => [k, { buys: txns[k].buys, sells: txns[k].sells, buyVolUsd: buyVol[k], sellVolUsd: sellVol[k], ...n[k] }]));
  return {
    coin: { ...summary(c, now), stats, decimals: 6, supply: 1e15, creator: c.creator, origCreator: null, updateAuthority: c.updateAuthority, mintAuthority: null, freezeAuthority: null,
      pool: c.pool, curve: c.curve, reservesSol: c.liqUsd / 2 / SOL_USD },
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
    else out.push({ t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v, buys: k.buys, sells: k.sells });
  }
  return { candles: out.filter((k) => k.t >= (Number(from) || 0)) };
}

function trades(mint, maker) {
  const c = coins.get(mint);
  return { trades: (c?.trades || []).filter((x) => !maker || x.user === maker).slice().reverse().map((x) => ({ ...x, dev: x.user === c.creator })) };
}

function traders(mint) {
  const c = coins.get(mint);
  if (!c || c.createdAt > nowS()) throw new ApiError(404, "We haven't seen this coin trade yet.");
  const rows = [...c.w].map(([wallet, e]) => ({
    wallet, buys: e.buys, sells: e.sells, boughtSol: e.bSol, soldSol: e.sSol, boughtUsd: e.bSol * SOL_USD, soldUsd: e.sSol * SOL_USD,
    tokensBought: e.bTok, tokensSold: e.sTok, netUsd: (e.sSol - e.bSol) * SOL_USD, firstT: e.first, lastT: Math.max(e.lastBuy, e.lastSell), dev: wallet === c.creator,
  }));
  rows.sort((a, b) => b.boughtUsd + b.soldUsd - (a.boughtUsd + a.soldUsd));
  return { traders: rows.slice(0, 50), since: nowS() - MAKERS_WINDOW };
}

/** The 20 largest token accounts: the curve or pool first, then wallets by what they still hold. */
function holders(mint) {
  const c = coins.get(mint);
  if (!c || c.createdAt > nowS()) throw new ApiError(404, "We haven't seen this coin trade yet.");
  const r = rng(hash(mint) ^ 0x9e3779b9), supply = 1e9, out = [];
  const p = c.price / SOL_USD;
  if (c.source === "pump" && !c.complete) out.push({ owner: c.curve, amount: Math.max(0, vTokAt(p) - VTOK_END), label: "curve" });
  else out.push({ owner: c.pool, amount: (c.liqUsd / 2 / c.price) * (0.9 + r() * 0.2), label: "pool" });
  const held = [...c.w].map(([w, e]) => [w, e.bTok - e.sTok]).filter(([, a]) => a > 0).sort((a, b) => b[1] - a[1]);
  for (const [w, a] of held.slice(0, c.complete ? 6 : 19)) out.push({ owner: w, amount: a, label: null }); // old coins: most holders bought before we watched
  const seen = new Set(out.map((h) => h.owner));
  for (let i = 0; out.length < 20 && i < 200; i++) {
    const w = pick(c, r);
    if (!seen.has(w)) { seen.add(w); out.push({ owner: w, amount: supply * (c.complete ? 0.03 : 0.004) * r() ** 1.6, label: null }); }
  }
  out.sort((a, b) => b.amount - a.amount);
  const rows = out.map((h) => ({ ...h, account: addr(rng(hash(h.owner + mint))), pct: (h.amount / supply) * 100 }));
  return { holders: rows, top10Pct: rows.filter((x) => !x.label).slice(0, 10).reduce((n, x) => n + x.pct, 0), supply, at: nowS() };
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

/** Sample profiles, signed in this browser by a key made for the demo (so "Signed by" really checks). */
async function sampleProfiles() {
  let keys;
  try { keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); } catch { return; }
  const signer = b58encode(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  const make = async (mint, fields, banner) => {
    const c = coins.get(mint);
    const was = c.creator;
    c.creator = signer;
    if (c.w.has(was)) { c.w.set(signer, c.w.get(was)); c.w.delete(was); for (const t of c.trades) if (t.user === was) t.user = signer; }
    const issued = nowS() - 3600 * 5;
    const bannerHash = banner ? await sha256Hex(banner) : null;
    const message = profileMessage({ mint, signer, issued, fieldsHash: await fieldsHash(fields), bannerHash });
    const signature = b64encode(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, keys.privateKey, new TextEncoder().encode(message))));
    profiles.set(mint, { profile: { mint, signer, issued, fields, bannerSha256: bannerHash, message, signature, role: "creator" }, banner });
  };
  const note = "Sample profile. On the live site this text, the links and the banner are whatever the coin's creator signed.";
  await make("9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", { description: note, website: "", x: "https://x.com/example", telegram: "", discord: "" }, await sampleBanner("/mock/fartcoin.jpg"));
  await make("61V8vBaqAGMpgDQi4JcAwo1dmBGHsyhzodcPqnEVpump", { description: note, website: "", x: "", telegram: "", discord: "" }, null);
  await make("QWGrxtHshT5qxoRWv7i7DSn7NZaYvLHKQbKFwxDpump", { description: note, website: "https://example.com", x: "https://x.com/example", telegram: "https://t.me/example", discord: "https://discord.gg/example" }, await sampleBanner("/mock/pippin.jpg"));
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
const startedAt = nowS();
export const start = () => (ready ||= (async () => { build(nowS()); await sampleProfiles(); })());

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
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
  if (["coin", "candles", "trades", "traders", "holders", "profile"].includes(p[0]) && !MINT.test(p[1] || "")) throw new ApiError(400, "That isn't a Solana address.");
  const now = nowS();
  switch (p[0]) {
    case "health": {
      const tpm = Math.round(launched(now).reduce((n, c) => n + c.perMin, 0));
      return { connected: true, lastEventAt: now - 1, lagSec: 1, eventsPerMin: tpm + 9, tradesPerMin: tpm, coinsTracked: launched(now).length, startedAt,
        makersWindow: MAKERS_WINDOW, solUsd: SOL_USD, dropped: { failed: 0, spoofed: 0, nonSolQuote: 0, truncated: 0 } };
    }
    case "coins": {
      if (q.get("mints") != null) {
        const mints = q.get("mints").split(",").map((m) => m.trim()).filter(Boolean);
        if (mints.length > 50) throw new ApiError(400, "Send 50 addresses or fewer.");
        if (!mints.length || !mints.every((m) => MINT.test(m))) throw new ApiError(400, "mints must be comma-separated Solana addresses.");
        const rows = mints.map((m) => coins.get(m)).filter((c) => c && c.createdAt <= now).map((c) => summary(c, now));
        return { coins: rows, total: rows.length, solUsd: SOL_USD, updatedAt: now };
      }
      const tab = ["trending", "new", "volume", "gainers", "graduating", "graduated"].includes(q.get("tab")) ? q.get("tab") : "trending";
      const win = WINDOWS[q.get("window")] ? q.get("window") : "h24";
      return list(tab, win, Math.min(100, Math.max(1, Number(q.get("limit")) || 50)), Math.min(5000, Math.max(0, Number(q.get("offset")) || 0)), filtersOf(q));
    }
    case "search": {
      const s = (q.get("q") || "").trim().toLowerCase();
      if (!s) return { coins: [] };
      return { coins: launched(now).filter((c) => c.mint.toLowerCase() === s || (c.symbol || "").toLowerCase().startsWith(s) || (c.name || "").toLowerCase().startsWith(s))
        .map((c) => summary(c, now)).sort((a, b) => b.vol.h24 - a.vol.h24).slice(0, 20) };
    }
    case "coin": return coinDetail(p[1]);
    case "candles": return candles(p[1], q.get("res"), q.get("from"));
    case "trades": {
      const maker = q.get("maker");
      if (maker && !MINT.test(maker)) throw new ApiError(400, "maker must be a Solana address.");
      return trades(p[1], maker);
    }
    case "traders": return traders(p[1]);
    case "holders": return holders(p[1]);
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
