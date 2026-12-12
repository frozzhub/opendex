// Every list filter, read by both the API (src/index.js, src/indexer.js) and the screener's panel, so they can't drift.
// Ranges go in the URL as min<Key> / max<Key>. w: measured over the chosen time window. signed: may be negative.
// A coin with no value for a range (not read yet, or not watched since launch) never passes that range.

export const GROUPS = [["metrics", "Metrics"], ["audit", "Audit"], ["socials", "Socials"]];

export const RANGES = [
  { g: "metrics", k: "Liq", label: "Liquidity", unit: "$", tip: "SOL in the curve or pool, both sides, in USD" },
  { g: "metrics", k: "Mcap", label: "Market cap", unit: "$" },
  { g: "metrics", k: "Vol", label: "Volume", unit: "$", w: true },
  { g: "metrics", k: "Net", label: "Net buy", unit: "$", w: true, signed: true, tip: "USD bought minus USD sold" },
  { g: "metrics", k: "Txns", label: "Txns", w: true },
  { g: "metrics", k: "Buys", label: "Buys", w: true },
  { g: "metrics", k: "Sells", label: "Sells", w: true },
  { g: "metrics", k: "Makers", label: "Makers", w: true, tip: "Wallets that traded. Unknown for windows the indexer hasn't watched in full" },
  { g: "metrics", k: "Change", label: "Change", unit: "%", w: true, signed: true },
  { g: "metrics", k: "Curve", label: "Curve progress", unit: "%", tip: "How far along its pump.fun bonding curve. Graduated coins are 100" },
  { g: "metrics", k: "Age", label: "Age", unit: "min", tip: "Minutes since the coin was created. 2h and 1d work too" },
  { g: "metrics", k: "Grad", label: "Graduated", unit: "min ago", tip: "Minutes since it left the bonding curve. 2h and 1d work too" },
  { g: "audit", k: "Top10", label: "Top 10 holders", unit: "%", tip: "Share of supply held by the 10 biggest wallets, curve and pool left out. Read in the background for coins on the lists, every hour" },
  { g: "audit", k: "Dev", label: "Dev holding", unit: "%", tip: "Share of supply the creator holds" },
  { g: "audit", k: "Snipers", label: "Snipers holding", unit: "%", tip: "Share of supply still held by wallets that bought in the first 15 seconds. Known for coins the indexer watched since launch" },
  { g: "audit", k: "Bot", label: "Bot volume", unit: "%", tip: "Share of volume from wallets that buy and sell the same amount over and over. Judged once a coin has traded 100 SOL" },
  { g: "audit", k: "DevCoins", label: "Dev's coins", tip: "Coins this creator has launched since opendex started watching, this one included" },
  { g: "audit", k: "DevGrads", label: "Dev's graduated", tip: "How many of the creator's coins left the bonding curve" },
];

// On/off filters: ?<key>=1
export const FLAGS = [
  { g: "audit", k: "revoked", label: "Mint and freeze revoked", tip: "Nobody can mint more or freeze wallets" },
  { g: "socials", k: "social", label: "At least one social" },
  { g: "socials", k: "x", label: "Has X" },
  { g: "socials", k: "tg", label: "Has Telegram" },
  { g: "socials", k: "web", label: "Has a website" },
  { g: "socials", k: "original", label: "Original socials", tip: "No other coin uses the same X, Telegram or website link" },
  { g: "socials", k: "profile", label: "Signed profile", tip: "The creator signed a profile on opendex" },
  { g: null, k: "suspect", label: "Show likely fakes" },
];

// One-of choices: ?<key>=<value>
export const CHOICES = [
  { g: "metrics", k: "launch", label: "Launched on", options: [["", "Any"], ["pump", "pump.fun"], ["other", "Other"]] },
  { g: "metrics", k: "venue", label: "Trading on", options: [["", "Any"], ["curve", "Curve"], ["amm", "PumpSwap"]] },
];

// Keyword lists, comma-separated, matched against name and symbol
export const WORDS = [{ k: "q", label: "Search keywords" }, { k: "ex", label: "Exclude keywords" }];

const MAX_WORDS = 10;
const LIMIT = 1e15;

/** URLSearchParams -> filter object. The API and the screener both read the URL through this. */
export function parseFilters(q) {
  const f = {};
  for (const r of RANGES) for (const side of ["min", "max"]) {
    const raw = q.get(side + r.k);
    const n = raw === null || raw.trim() === "" ? NaN : Number(raw);
    if (Number.isFinite(n)) f[side + r.k] = Math.min(LIMIT, Math.max(r.signed ? -LIMIT : 0, n));
  }
  for (const x of FLAGS) if (q.get(x.k) === "1") f[x.k] = true;
  for (const c of CHOICES) { const v = q.get(c.k); if (v && c.options.some(([o]) => o && o === v)) f[c.k] = v; }
  for (const w of WORDS) {
    const list = String(q.get(w.k) || "").toLowerCase().split(",").map((s) => s.trim().slice(0, 32)).filter(Boolean).slice(0, MAX_WORDS);
    if (list.length) f[w.k] = list;
  }
  return f;
}

/** filter object -> URLSearchParams entries, in a stable order */
export function filterQuery(f, u = new URLSearchParams()) {
  for (const w of WORDS) if (f[w.k]?.length) u.set(w.k, f[w.k].join(","));
  for (const r of RANGES) for (const side of ["min", "max"]) if (f[side + r.k] != null) u.set(side + r.k, String(f[side + r.k]));
  for (const c of CHOICES) if (f[c.k]) u.set(c.k, f[c.k]);
  for (const x of FLAGS) if (f[x.k]) u.set(x.k, "1");
  return u;
}

/** How many filters are on, per group and in all ("suspect" counts in all only). */
export function countFilters(f) {
  const n = { all: 0 };
  const add = (g) => { n.all++; if (g) n[g] = (n[g] || 0) + 1; };
  for (const w of WORDS) if (f[w.k]?.length) add(null);
  for (const r of RANGES) if (f["min" + r.k] != null || f["max" + r.k] != null) add(r.g);
  for (const c of CHOICES) if (f[c.k]) add(c.g);
  for (const x of FLAGS) if (f[x.k]) add(x.g);
  return n;
}
