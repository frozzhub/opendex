// The one Durable Object: holds the Helius log stream, builds candles and stats, stores coins and profiles in its SQLite.
// Writes are one candle row per coin per closed minute (spike: ~420 coins trade per minute), never one per trade.
import { DurableObject } from "cloudflare:workers";
import { PUMP, PUMPSWAP, WSOL, parseNotification } from "./decode.js";
import { Minutes, priceSol, windows, rollup } from "./agg.js";
import { rpcUrl, assetsBatch, poolAccounts, solUsd as fetchSolUsd, uriImage } from "./chain.js";
import { verifyProfile } from "./profile.js";
import { listed, trendScore, compareRank } from "./rules.js";

const DAY = 86400;
const TICK_MS = 5000;
const RING = 50; // recent trades kept per coin, memory only
const MAX_LIVE = 40000; // coins kept in memory; oldest by last trade go first
const PENDING_CAP = 5000; // notifications waiting on an unknown PumpSwap pool
const META_EVERY = 60; // seconds between DAS batches (credits: one call a minute)
const KEEP_CANDLES = 3 * DAY; // shortcut: 1m candles kept 3 days, no longer history; add an hourly table when charts need more
const WINDOWS = { m5: 300, h1: 3600, h6: 21600, h24: DAY };

const now = () => Math.floor(Date.now() / 1000);

export class Indexer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.minutes = new Minutes();
    this.live = new Map(); // mint -> { price, liqSol, lastT, win, winAt, ring: [] }
    this.coins = new Map(); // mint -> coin row cache
    this.pools = new Map(); // pool -> { baseMint, quoteMint, coinCreator }
    this.pending = new Map(); // pool -> [notification]
    this.pendingCount = 0;
    this.metaQueue = new Set();
    this.imageQueue = [];
    this.recompute = new Set();
    this.ws = null;
    this.h = { connected: false, lastEventAt: 0, startedAt: now(), events: 0, minuteEvents: [], dropped: { failed: 0, spoofed: 0, nonSolQuote: 0, truncated: 0, late: 0, sidePool: 0 }, connectedAt: 0 };
    this.solUsd = 0;
    this.lastMeta = 0;
    this.lastSweep = 0;
    this.lastSlide = 0;
    this.unflushed = [];
    this.listCache = new Map();
    ctx.blockConcurrencyWhile(async () => {
      this.migrate();
      this.solUsd = Number(this.kv("solUsd") || 0);
      for (const r of this.sql.exec("SELECT pool, base, quote, coin_creator FROM pools")) this.pools.set(r.pool, { baseMint: r.base, quoteMint: r.quote, coinCreator: r.coin_creator });
      const since = now() - DAY;
      for (const r of this.sql.exec("SELECT DISTINCT mint FROM candles WHERE t >= ?", since)) this.recompute.add(r.mint);
      if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + 100);
    });
  }

  migrate() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS coins (mint TEXT PRIMARY KEY, name TEXT, symbol TEXT, uri TEXT, image TEXT, decimals INTEGER DEFAULT 6, supply REAL,
        creator TEXT, orig_creator TEXT, update_auth TEXT, mint_auth TEXT, freeze_auth TEXT, mutable INTEGER, curve TEXT, pool TEXT,
        source TEXT, complete INTEGER DEFAULT 0, created_at INTEGER, first_seen INTEGER, meta_tries INTEGER DEFAULT 0, meta_at INTEGER,
        price_sol REAL, liq_sol REAL, last_t INTEGER); -- price_sol is SOL per RAW unit; decimals are applied on read
      CREATE INDEX IF NOT EXISTS coins_symbol ON coins(symbol COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS coins_name ON coins(name COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS candles (mint TEXT, t INTEGER, o REAL, h REAL, l REAL, c REAL, v REAL, buys INTEGER, sells INTEGER, PRIMARY KEY (mint, t)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS candles_t ON candles(t);
      CREATE TABLE IF NOT EXISTS pools (pool TEXT PRIMARY KEY, base TEXT, quote TEXT, coin_creator TEXT);
      CREATE TABLE IF NOT EXISTS profiles (mint TEXT PRIMARY KEY, json TEXT NOT NULL, banner BLOB, issued INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
    `);
  }
  kv(k, v) {
    if (v === undefined) return this.sql.exec("SELECT v FROM kv WHERE k = ?", k).toArray()[0]?.v;
    this.sql.exec("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, String(v));
  }

  // ---------- stream ----------
  async connect() {
    if (this.ws) return;
    const url = rpcUrl(this.env);
    if (!url) throw new Error("SOLANA_RPC_URL is not set");
    const res = await fetch(url, { headers: { Upgrade: "websocket" }, signal: AbortSignal.timeout(10_000) });
    const ws = res.webSocket;
    if (!ws) throw new Error(`websocket upgrade refused: HTTP ${res.status}`);
    ws.accept();
    this.ws = ws;
    this.h.connected = true;
    this.h.connectedAt = now();
    [PUMP, PUMPSWAP].forEach((p, i) => ws.send(JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "logsSubscribe", params: [{ mentions: [p] }, { commitment: "confirmed" }] })));
    const drop = () => { if (this.ws === ws) { this.ws = null; this.h.connected = false; } };
    ws.addEventListener("message", (m) => { try { this.onMessage(m.data); } catch (e) { console.error("ingest", e.stack || e); } });
    ws.addEventListener("close", drop);
    ws.addEventListener("error", drop);
  }

  onMessage(raw) {
    const d = JSON.parse(raw);
    if (d.error) { this.h.error = `subscribe: ${String(d.error.message || d.error.code).slice(0, 120)}`; return; }
    const r = d.params?.result;
    if (!r?.value) return;
    this.h.lastEventAt = now();
    this.h.events++;
    if (r.value.err) { this.h.dropped.failed++; return; }
    this.ingest({ signature: r.value.signature, slot: r.context?.slot, logs: r.value.logs || [] });
  }

  // onlyPool: re-run of a notification that waited on that pool; everything else in it was already counted.
  ingest(n, onlyPool = null) {
    const out = parseNotification(n, (p) => this.pools.get(p));
    if (onlyPool) {
      for (const t of out.trades) if (t.pool === onlyPool) this.addTrade(t);
      return;
    }
    this.h.dropped.spoofed += out.counts.spoofed;
    this.h.dropped.truncated += out.counts.truncated;
    this.h.dropped.nonSolQuote += out.counts.nonSolQuote;
    for (const p of out.pools) {
      this.pools.set(p.pool, { baseMint: p.baseMint, quoteMint: p.quoteMint, coinCreator: p.coinCreator });
      this.sql.exec("INSERT OR REPLACE INTO pools (pool, base, quote, coin_creator) VALUES (?, ?, ?, ?)", p.pool, p.baseMint, p.quoteMint, p.coinCreator);
      this.ensureCoin(p.baseMint === WSOL ? p.quoteMint : p.baseMint, "pumpswap"); // a new pool never becomes the coin's pool by itself (see isMain)
    }
    for (const c of out.creates) {
      this.sql.exec(`INSERT INTO coins (mint, name, symbol, uri, curve, creator, orig_creator, source, created_at, first_seen, decimals, supply)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pump', ?, ?, 6, 1e15)
        ON CONFLICT(mint) DO UPDATE SET name = excluded.name, symbol = excluded.symbol, uri = excluded.uri, curve = excluded.curve,
          orig_creator = excluded.orig_creator, created_at = excluded.created_at`,
        c.mint, c.name, c.symbol, c.uri, c.curve, c.creator, c.creator, c.t, now());
      this.coins.delete(c.mint);
      this.ensureCoin(c.mint, "pump");
      this.imageQueue.push([c.mint, c.uri]);
      this.metaQueue.add(c.mint);
    }
    for (const c of out.completes) { this.sql.exec("UPDATE coins SET complete = 1 WHERE mint = ?", c.mint); this.coins.delete(c.mint); }
    for (const t of out.trades) this.addTrade(t);
    for (const pool of out.unknownPools) {
      if (this.pendingCount >= PENDING_CAP) break;
      const q = this.pending.get(pool) || [];
      q.push(n);
      this.pending.set(pool, q);
      this.pendingCount++;
    }
  }

  addTrade(t) {
    const coin = this.ensureCoin(t.mint, t.source);
    let l = this.live.get(t.mint);
    if (!l) { l = { ring: [], win: null, first: null, pools: new Map() }; this.live.set(t.mint, l); }
    if (!this.isMain(coin, l, t)) { this.h.dropped.sidePool++; return; }
    this.h.trades = (this.h.trades || 0) + 1;
    // Prices are kept in SOL per raw unit (decimals 0), so a coin whose decimals are not fetched yet is never stored wrong.
    if (!this.minutes.add(t, 0)) { this.h.dropped.late++; return; }
    l.price = priceSol(t, 0);
    l.first ??= l.price;
    l.liqSol = t.liqSol / 1e9;
    l.lastT = t.t;
    l.ring.push({ sig: t.sig, t: t.t, side: t.side, sol: t.sol / 1e9, tokensRaw: t.tokens, priceRaw: l.price, user: t.user });
    if (l.ring.length > RING) l.ring.shift();
    // The creator (a profile signer) is taken from pump.fun itself, or once from the coin's main pool. Anyone can make a
    // PumpSwap pool and name any coin_creator, so a side pool never sets it and the main pool never replaces it.
    const trusted = t.source === "pump" || (!coin.creator && !coin.orig_creator && t.pool === coin.pool && coin.mint.endsWith("pump"));
    if (trusted && t.creator && t.creator !== coin.creator) {
      coin.creator = t.creator;
      this.sql.exec("UPDATE coins SET creator = ? WHERE mint = ?", t.creator, t.mint);
    }
  }

  /** Which venue sets a coin's price: the pump.fun curve until it completes, then the PumpSwap pool holding the most SOL.
   *  A new pool takes over only with 1.5x the main pool's SOL, so a dust pool can't move the price, liquidity or buy link. */
  isMain(coin, l, t) {
    if (t.source === "pump") return true; // only pump.fun can emit these (decode.js checks the invoke stack)
    if (coin.source === "pump" && !coin.complete) return false; // still on its curve: every pool is a side pool
    l.pools.set(t.pool, t.liqSol);
    if (t.pool !== coin.pool) {
      const mainLiq = coin.pool ? l.pools.get(coin.pool) ?? (coin.liq_sol ?? 0) * 1e9 : 0;
      if (coin.pool && !(t.liqSol > mainLiq * 1.5)) return false;
      coin.pool = t.pool;
      this.sql.exec("UPDATE coins SET pool = ? WHERE mint = ?", t.pool, coin.mint);
    }
    return true;
  }

  ensureCoin(mint, source = "pumpswap") {
    let c = this.coins.get(mint);
    if (!c) c = this.sql.exec("SELECT * FROM coins WHERE mint = ?", mint).toArray()[0];
    if (!c) {
      const t = now();
      this.sql.exec("INSERT INTO coins (mint, source, first_seen, decimals) VALUES (?, ?, ?, 6)", mint, source, t);
      c = { mint, source, pool: null, creator: null, first_seen: t, decimals: 6 };
      this.metaQueue.add(mint);
    } else if (source === "pump" && c.source !== "pump") {
      this.sql.exec("UPDATE coins SET source = 'pump' WHERE mint = ?", mint); // seen on the curve: pools stay side pools until it completes
      c.source = "pump";
    }
    this.coins.set(mint, c);
    if (this.coins.size > MAX_LIVE) this.coins.delete(this.coins.keys().next().value);
    return c;
  }

  // ---------- the 5 s tick ----------
  async alarm() {
    const t = now();
    // No event for 30 s (dead socket, or a subscription Helius refused): drop it and connect again in this same tick.
    if (this.h.connected && t - Math.max(this.h.lastEventAt, this.h.connectedAt || 0) > 30) { try { this.ws.close(); } catch {} this.ws = null; this.h.connected = false; }
    try { await this.connect(); } catch (e) { this.h.error = String(e.message).replace(/api-key=[^&\s]+/g, "api-key=***"); console.error("connect", this.h.error); }
    await this.step(t, "closeMinutes", () => this.closeMinutes(t));
    await this.step(t, "pools", () => this.resolvePools());
    await this.step(t, "images", () => this.fetchImages());
    if (t - this.lastMeta >= META_EVERY) { this.lastMeta = t; await this.step(t, "meta", () => this.fetchMeta()); await this.step(t, "solUsd", () => this.refreshSolUsd()); }
    await this.step(t, "recompute", () => this.recomputeSome(t, 1500));
    if (t - this.lastSlide >= 120) { this.lastSlide = t; for (const m of this.live.keys()) this.recompute.add(m); } // windows slide with no new trades
    if (t - this.lastSweep >= 600) { this.lastSweep = t; await this.step(t, "sweep", () => this.sweep(t)); }
    this.h.minuteEvents.push([t, this.h.events, this.h.trades || 0]);
    while (this.h.minuteEvents.length && this.h.minuteEvents[0][0] < t - 60) this.h.minuteEvents.shift();
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }
  async step(t, name, f) { try { await f(); } catch (e) { console.error(name, e.stack || e); } }

  closeMinutes(t) {
    const closed = [...this.unflushed, ...this.minutes.close(Math.floor(t / 60) * 60)];
    this.unflushed = [];
    if (!closed.length) return;
    try {
      this.writeCandles(closed);
    } catch (e) {
      this.unflushed = closed.slice(-50_000); // retried next tick; a long outage keeps the newest only
      throw e;
    }
    for (const c of closed) this.recompute.add(c.mint);
    this.listCache.clear();
  }
  writeCandles(closed) {
    this.ctx.storage.transactionSync(() => {
      for (const c of closed) {
        this.sql.exec("INSERT INTO candles (mint, t, o, h, l, c, v, buys, sells) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(mint, t) DO UPDATE SET h = max(h, excluded.h), l = min(l, excluded.l), c = excluded.c, v = v + excluded.v, buys = buys + excluded.buys, sells = sells + excluded.sells",
          c.mint, c.t, c.o, c.h, c.l, c.c, c.v, c.buys, c.sells);
        const l = this.live.get(c.mint);
        if (l) this.sql.exec("UPDATE coins SET price_sol = ?, liq_sol = ?, last_t = ? WHERE mint = ?", l.price, l.liqSol, l.lastT, c.mint);
      }
    });
  }

  // Stats from closed candles; the open minute is added at read time in summary().
  recomputeSome(t, max) {
    let n = 0;
    for (const mint of this.recompute) {
      if (n++ >= max) break;
      this.recompute.delete(mint);
      const before = this.sql.exec("SELECT t, o, h, l, c, v, buys, sells FROM candles WHERE mint = ? AND t < ? ORDER BY t DESC LIMIT 1", mint, t - DAY).toArray();
      const rows = this.sql.exec("SELECT t, o, h, l, c, v, buys, sells FROM candles WHERE mint = ? AND t >= ? ORDER BY t", mint, t - DAY).toArray();
      const candles = [...before, ...rows];
      if (!candles.length) continue;
      let l = this.live.get(mint);
      if (!l) {
        const c = this.sql.exec("SELECT price_sol, liq_sol, last_t FROM coins WHERE mint = ?", mint).toArray()[0] || {};
        const last = candles[candles.length - 1];
        l = { ring: [], price: c.price_sol ?? last.c, liqSol: c.liq_sol ?? 0, lastT: c.last_t ?? last.t, first: candles[0].o };
        this.live.set(mint, l);
      }
      const w = windows(candles, t, null);
      // Reference prices, so the live price can be compared without re-reading candles.
      const ref = {};
      for (const k of Object.keys(WINDOWS)) ref[k] = w.change[k] == null || w.priceSol == null ? null : w.priceSol / (1 + w.change[k] / 100);
      l.win = { ...w, ref, at: t, firstT: candles[0].t };
    }
  }

  sweep(t) {
    for (const [mint, l] of this.live) if ((l.lastT || 0) < t - DAY) this.live.delete(mint);
    if (this.live.size > MAX_LIVE) {
      const old = [...this.live].sort((a, b) => (a[1].lastT || 0) - (b[1].lastT || 0)).slice(0, this.live.size - MAX_LIVE);
      for (const [m] of old) this.live.delete(m);
    }
    this.sql.exec("DELETE FROM candles WHERE t < ?", t - KEEP_CANDLES);
    // Coins with no trade in 7 days and no profile leave the table, so it doesn't grow forever (pump makes ~20k a day).
    this.sql.exec("DELETE FROM coins WHERE coalesce(last_t, first_seen) < ? AND mint NOT IN (SELECT mint FROM profiles)", t - 7 * DAY);
    this.coins.clear();
    for (const l of this.live.values()) if ((l.lastT || 0) < t - 3600 && l.ring.length) l.ring = []; // memory: trades shown only for coins active this hour
  }

  async resolvePools() {
    if (!this.pending.size) return;
    const want = [...this.pending.keys()].slice(0, 300);
    const got = await poolAccounts(this.env, want);
    for (const pool of want) {
      const info = got.get(pool);
      const q = this.pending.get(pool);
      this.pending.delete(pool);
      this.pendingCount -= q.length;
      if (!info) continue; // not a PumpSwap pool we can read; its trades stay out
      this.pools.set(pool, info);
      this.sql.exec("INSERT OR REPLACE INTO pools (pool, base, quote, coin_creator) VALUES (?, ?, ?, ?)", pool, info.baseMint, info.quoteMint, info.coinCreator);
      for (const n of q) this.ingest(n, pool);
    }
  }

  async fetchImages() {
    const batch = this.imageQueue.splice(0, 8);
    await Promise.all(batch.map(async ([mint, uri]) => {
      const img = await uriImage(uri);
      if (img) { this.sql.exec("UPDATE coins SET image = ? WHERE mint = ?", img, mint); this.coins.delete(mint); }
    }));
  }

  async fetchMeta() {
    if (!this.metaQueue.size) return;
    const mints = [...this.metaQueue].slice(0, 1000);
    mints.forEach((m) => this.metaQueue.delete(m));
    const got = await assetsBatch(this.env, mints);
    for (const mint of mints) {
      const a = got.get(mint);
      if (!a) {
        const r = this.sql.exec("UPDATE coins SET meta_tries = meta_tries + 1 WHERE mint = ? RETURNING meta_tries", mint).toArray()[0];
        if (r && r.meta_tries < 3) this.metaQueue.add(mint);
        continue;
      }
      this.sql.exec(`UPDATE coins SET name = coalesce(name, ?), symbol = coalesce(symbol, ?), image = coalesce(image, ?), decimals = ?, supply = ?,
          update_auth = ?, mint_auth = ?, freeze_auth = ?, mutable = ?, meta_at = ? WHERE mint = ?`,
        a.name ?? null, a.symbol ?? null, a.image ?? null, a.decimals ?? 6, a.supply ?? null, a.updateAuthority ?? null, a.mintAuthority ?? null, a.freezeAuthority ?? null, a.mutable ? 1 : 0, now(), mint);
      this.coins.delete(mint);
    }
  }

  async refreshSolUsd() {
    const p = await fetchSolUsd();
    if (p > 0) { this.solUsd = p; this.kv("solUsd", p); }
  }

  // ---------- reads ----------
  ensureCoinRead(mint) {
    return this.coins.get(mint) || this.sql.exec("SELECT * FROM coins WHERE mint = ?", mint).toArray()[0] || null;
  }

  summary(mint, t = now()) {
    const l = this.live.get(mint);
    const c = this.ensureCoinRead(mint);
    if (!c || !l || l.price == null) return null;
    const usd = this.solUsd;
    const open = this.minutes.open(mint);
    const w = l.win;
    const change = {}, vol = {}, volSol = {}, txns = {};
    for (const [k, secs] of Object.entries(WINDOWS)) {
      const inWin = !!w; // windows slide every 2 minutes (alarm), so they are at most that stale
      // A change needs a real starting price: a candle from before the window, or the coin's launch inside it.
      // A coin we only started watching mid-life has neither for long windows, so it shows no change rather than a wrong one.
      const launched = c.created_at && c.created_at >= t - secs;
      const ref = w && (w.firstT < t - secs || launched) ? w.ref[k] : launched ? l.first : null;
      change[k] = ref ? (l.price / ref - 1) * 100 : null;
      volSol[k] = (inWin ? w.volSol[k] : 0) + (open?.v || 0);
      vol[k] = volSol[k] * usd;
      txns[k] = { buys: (inWin ? w.txns[k].buys : 0) + (open?.buys || 0), sells: (inWin ? w.txns[k].sells : 0) + (open?.sells || 0) };
    }
    const rs = { vol1h: Math.round(volSol.h1 * 1e9), buys1h: txns.h1.buys, sells1h: txns.h1.sells, liq: Math.round((l.liqSol || 0) * 1e9) };
    const k = 10 ** (c.decimals ?? 6);
    return {
      mint, name: c.name || null, symbol: c.symbol || null, image: c.image || null, source: c.source, complete: !!c.complete,
      createdAt: c.created_at || null, firstSeen: c.first_seen, priceSol: l.price * k, priceUsd: l.price * k * usd, mcapUsd: c.supply ? l.price * c.supply * usd : l.price * k * 1e9 * usd, liqUsd: (l.liqSol || 0) * 2 * usd,
      change, vol, txns, score: trendScore(rs), listed: listed(rs), profile: this.hasProfile(mint), _rules: rs,
    };
  }

  imageUrl(mint) {
    return this.ensureCoinRead(mint)?.image || null;
  }

  hasProfile(mint) {
    this.profileSet ??= new Set(this.sql.exec("SELECT mint FROM profiles").toArray().map((r) => r.mint));
    return this.profileSet.has(mint);
  }

  list({ tab = "trending", window = "h24", limit = 50, offset = 0 }) {
    const key = `${tab}:${window}`;
    let all = this.listCache.get(key);
    if (!all || all.at < Date.now() - 3000) {
      const t = now();
      let rows = [...this.live.keys()].map((m) => this.summary(m, t)).filter(Boolean);
      if (tab === "trending") rows = rows.filter((r) => r.listed).sort((a, b) => compareRank({ mint: a.mint, stats: a._rules }, { mint: b.mint, stats: b._rules }));
      else if (tab === "new") rows = rows.filter((r) => r.createdAt).sort((a, b) => b.createdAt - a.createdAt || (a.mint < b.mint ? -1 : 1));
      else if (tab === "volume") rows.sort((a, b) => b.vol[window] - a.vol[window]);
      else if (tab === "gainers") rows = rows.filter((r) => r.listed && r.change[window] != null).sort((a, b) => b.change[window] - a.change[window]);
      all = { at: Date.now(), rows };
      this.listCache.set(key, all);
    }
    return { coins: all.rows.slice(offset, offset + limit).map(strip), total: all.rows.length, solUsd: this.solUsd, updatedAt: now() };
  }

  search(q) {
    q = String(q || "").trim().slice(0, 64);
    if (!q) return { coins: [] };
    // No ESCAPE clause, so SQLite uses the NOCASE indexes (EXPLAIN: MULTI-INDEX OR); wildcards are dropped instead.
    const like = q.replace(/[%_]/g, "") + "%";
    const mints = this.sql.exec("SELECT mint FROM coins WHERE mint = ? OR symbol LIKE ? OR name LIKE ? LIMIT 200", q, like, like).toArray().map((r) => r.mint);
    const t = now();
    const rows = mints.map((m) => this.summary(m, t)).filter(Boolean).sort((a, b) => b.vol.h24 - a.vol.h24).slice(0, 20);
    return { coins: rows.map(strip) };
  }

  coin(mint) {
    const c = this.ensureCoinRead(mint);
    if (!c) return null;
    const s = this.summary(mint);
    const l = this.live.get(mint);
    const p = this.profile(mint);
    const flags = [];
    if (c.mint_auth) flags.push({ id: "mintAuthority", level: "warn", text: "Mint authority is live: more supply can be minted." });
    if (c.freeze_auth) flags.push({ id: "freezeAuthority", level: "warn", text: "Freeze authority is live: holders' tokens can be frozen." });
    if (c.mutable && c.update_auth && c.source !== "pump") flags.push({ id: "mutableMetadata", level: "info", text: "Name and image can still be changed by the update authority." });
    if (!p) flags.push({ id: "noProfile", level: "info", text: "No signed profile yet." });
    if (c.created_at > now() - 3600) flags.push({ id: "new", level: "info", text: "Created less than an hour ago." });
    const base = s ? strip(s) : { mint, name: c.name, symbol: c.symbol, image: c.image, source: c.source, complete: !!c.complete, createdAt: c.created_at || null, firstSeen: c.first_seen };
    return {
      coin: { ...base, decimals: c.decimals ?? 6, supply: c.supply ?? null, creator: c.creator || null, origCreator: c.orig_creator || null, updateAuthority: c.update_auth || null,
        mintAuthority: c.mint_auth || null, freezeAuthority: c.freeze_auth || null, pool: c.pool || null, curve: c.curve || null, reservesSol: l?.liqSol ?? null },
      profile: p, flags,
    };
  }

  candles(mint, res = "1m", from = 0) {
    const r = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600 }[res] || 60;
    const t0 = Math.max(Number(from) || 0, now() - KEEP_CANDLES);
    let rows = this.sql.exec("SELECT t, o, h, l, c, v, buys, sells FROM candles WHERE mint = ? AND t >= ? ORDER BY t", mint, t0).toArray();
    const open = this.minutes.open(mint);
    if (open) rows.push(open);
    if (r > 60) rows = rollup(rows, r);
    const u = this.solUsd * 10 ** (this.ensureCoinRead(mint)?.decimals ?? 6); // shortcut: today's SOL price for all history; store SOL/USD per hour if long charts need it
    return { candles: rows.map((c) => ({ t: c.t, o: c.o * u, h: c.h * u, l: c.l * u, c: c.c * u, v: c.v * this.solUsd, buys: c.buys, sells: c.sells })) };
  }

  trades(mint) {
    const l = this.live.get(mint);
    const k = 10 ** (this.ensureCoinRead(mint)?.decimals ?? 6), u = this.solUsd;
    return { trades: (l?.ring || []).slice().reverse().map((x) => ({ sig: x.sig, t: x.t, side: x.side, sol: x.sol, tokens: x.tokensRaw / k, priceUsd: x.priceRaw * k * u, user: x.user })) };
  }

  health() {
    const t = now();
    const m = this.h.minuteEvents;
    return {
      connected: this.h.connected, lastEventAt: this.h.lastEventAt, lagSec: this.h.lastEventAt ? t - this.h.lastEventAt : null,
      eventsPerMin: m.length > 1 ? Math.round(((m[m.length - 1][1] - m[0][1]) * 60) / Math.max(1, m[m.length - 1][0] - m[0][0])) : 0,
      tradesPerMin: m.length > 1 ? Math.round(((m[m.length - 1][2] - m[0][2]) * 60) / Math.max(1, m[m.length - 1][0] - m[0][0])) : 0,
      coinsTracked: this.live.size, startedAt: this.h.startedAt, openMinutes: this.minutes.size(), pendingPools: this.pending.size,
      metaQueue: this.metaQueue.size, solUsd: this.solUsd, dropped: this.h.dropped, error: this.h.error || null,
    };
  }

  // ---------- profiles ----------
  profile(mint) {
    const r = this.sql.exec("SELECT json FROM profiles WHERE mint = ?", mint).toArray()[0];
    return r ? JSON.parse(r.json) : null;
  }
  banner(mint) {
    const r = this.sql.exec("SELECT banner FROM profiles WHERE mint = ?", mint).toArray()[0];
    return r?.banner ? new Uint8Array(r.banner) : null;
  }
  profiles() {
    return { profiles: this.sql.exec("SELECT json FROM profiles ORDER BY issued DESC").toArray().map((r) => JSON.parse(r.json)) };
  }

  async saveProfile(body) {
    const mint = typeof body?.mint === "string" ? body.mint : "";
    let c = this.ensureCoinRead(mint);
    if (!c) return { status: 404, error: "We haven't seen this coin trade yet. Listing is automatic once it trades on pump.fun or PumpSwap." };
    // Check the signature and fields first (as if the signer were an authority), so junk POSTs cost no Helius call.
    const pre = await verifyProfile(body, [body.signer], 0, now());
    if (!pre.ok && pre.status !== 403) return { status: pre.status, error: pre.error };
    const known = [c.creator, c.orig_creator, c.update_auth, c.mint_auth];
    if (!c.meta_at && !known.includes(body.signer)) { // authorities may not be fetched yet
      const a = (await assetsBatch(this.env, [mint])).get(mint);
      if (a) {
        this.sql.exec("UPDATE coins SET update_auth = ?, mint_auth = ?, freeze_auth = ?, mutable = ?, meta_at = ? WHERE mint = ?", a.updateAuthority ?? null, a.mintAuthority ?? null, a.freezeAuthority ?? null, a.mutable ? 1 : 0, now(), mint);
        this.coins.delete(mint);
        c = this.ensureCoinRead(mint);
      }
    }
    const roles = [["creator", c.creator], ["creator", c.orig_creator], ["updateAuthority", c.update_auth], ["mintAuthority", c.mint_auth]].filter(([, a]) => a);
    const prev = this.sql.exec("SELECT issued FROM profiles WHERE mint = ?", mint).toArray()[0]?.issued || 0;
    const r = await verifyProfile(body, roles.map(([, a]) => a), prev, now());
    if (!r.ok) return { status: r.status, error: r.error };
    // Another save may have landed while we awaited; re-check against the stored one, with no await before the write.
    const latest = this.sql.exec("SELECT issued FROM profiles WHERE mint = ?", mint).toArray()[0]?.issued || 0;
    if (!(r.profile.issued > latest)) return { status: 403, error: "A newer update for this coin is already saved." };
    const profile = { ...r.profile, role: roles.find(([, a]) => a === r.profile.signer)[0] };
    this.sql.exec("INSERT INTO profiles (mint, json, banner, issued) VALUES (?, ?, ?, ?) ON CONFLICT(mint) DO UPDATE SET json = excluded.json, banner = excluded.banner, issued = excluded.issued",
      mint, JSON.stringify(profile), r.bannerBytes || null, profile.issued);
    this.profileSet?.add(mint);
    return { status: 200, profile };
  }

  // Cron pokes this so a fresh deploy starts streaming within a minute.
  async poke() {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 100);
    return this.health();
  }
}

function strip(s) {
  const { _rules, ...rest } = s;
  return rest;
}
