// The one Durable Object: holds the Helius log stream, builds candles and stats, stores coins and profiles in its SQLite.
// Writes are one candle row per coin per closed minute (spike: ~420 coins trade per minute), never one per trade.
import { DurableObject } from "cloudflare:workers";
import { PUMP, PUMPSWAP, WSOL, parseNotification } from "./decode.js";
import { Minutes, priceSol, windows, rollup, hourlyCloses } from "./agg.js";
import { WalletStats, Makers } from "./wallets.js";
import { rpc, rpcUrl, assetsBatch, poolAccounts, solUsd as fetchSolUsd, metaJson, cleanMeta, linkKey } from "./chain.js";
import { verifyProfile } from "./profile.js";
import { RANGES, FLAGS } from "../public/js/filterspec.js";
import { bondingCurve, canonicalPool } from "./pda.js";
import { listed, trendScore, compareRank, suspectSelf, tickerOwners, tickerKey, churnShare, earlyHold, mayEdit, HOLDER_BPS, SHARED_AUTHORITIES } from "./rules.js";

const DAY = 86400;
const TICK_MS = 5000;
const RING = 50; // recent trades kept per coin, memory only
const MAX_LIVE = 40000; // coins kept in memory; oldest by last trade go first
const PENDING_CAP = 5000; // notifications waiting on an unknown PumpSwap pool
const META_EVERY = 60; // seconds between DAS batches (credits: one call a minute)
const KEEP_CANDLES = 3 * DAY; // shortcut: 1m candles kept 3 days, no longer history; add an hourly table when charts need more
const CURVE_TOK = 793_100_000e6; // pump.fun real token reserves of a fresh curve (raw units)
const HOLDERS_TTL = 60_000;
const HOLDER_CHECK_EVERY = 15; // seconds between background holder reads (each is 2 RPC calls: ~350k credits a month)
const HOLDER_RECHECK = 3600; // a coin's holders are read again after this many seconds
const STATS_EVERY = 300; // seconds between rebuilds of creator history and reused-link sets (SQL only)
const LINKS_PER_TICK = 4; // listed coins whose metadata links are read per tick (IPFS gateways, no RPC)
const HOLDERS_BUDGET = 12; // fresh holder fetches per minute for the whole DO (each is 2-3 RPC calls)
const TRADERS_TTL = 5000;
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
    this.h = { connected: false, lastEventAt: 0, startedAt: now(), events: 0, minuteEvents: [], dropped: { failed: 0, spoofed: 0, nonSolQuote: 0, truncated: 0, late: 0, sidePool: 0 }, connectedAt: 0,
      bg: { holders: { ok: 0, fail: 0, due: 0, err: null }, links: { ok: 0, fail: 0, noUri: 0, due: 0 } } }; // background reads since start
    this.holderTried = new Map(); this.linksTried = new Map(); // mint -> unix time of the last background attempt
    this.solUsd = 0;
    this.lastMeta = 0;
    this.lastSweep = 0;
    this.lastSlide = 0;
    this.unflushed = [];
    this.listCache = new Map();
    this.wallets = new WalletStats(this.h.startedAt); // top traders and dev activity
    this.makers = new Makers(this.h.startedAt); // makers / buyers / sellers counts
    this.holderCache = new Map(); // mint -> { at, p }
    this.holderFetches = []; // start times (ms) of fresh holder fetches in the last minute
    this.sums = null; // { at, rows } all coin summaries, shared by every tab
    this.tradersCache = new Map(); // mint -> { at, r }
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
        price_sol REAL, liq_sol REAL, last_t INTEGER, completed_at INTEGER); -- price_sol is SOL per RAW unit; decimals are applied on read
      CREATE INDEX IF NOT EXISTS coins_symbol ON coins(symbol COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS coins_name ON coins(name COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS candles (mint TEXT, t INTEGER, o REAL, h REAL, l REAL, c REAL, v REAL, buys INTEGER, sells INTEGER, bv REAL, PRIMARY KEY (mint, t)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS candles_t ON candles(t);
      CREATE TABLE IF NOT EXISTS pools (pool TEXT PRIMARY KEY, base TEXT, quote TEXT, coin_creator TEXT);
      CREATE TABLE IF NOT EXISTS profiles (mint TEXT PRIMARY KEY, json TEXT NOT NULL, banner BLOB, issued INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
    `);
    // v1.1 columns on tables made by v1. Old candle rows keep bv NULL (buy/sell split unknown).
    for (const [table, col, type] of [["candles", "bv", "REAL"], ["coins", "completed_at", "INTEGER"], ["coins", "r_tok", "REAL"], ["coins", "init_rtok", "REAL"], ["coins", "top10", "REAL"], ["coins", "top10_at", "INTEGER"], ["coins", "dev_pct", "REAL"],
      ["coins", "x", "TEXT"], ["coins", "tg", "TEXT"], ["coins", "web", "TEXT"], ["coins", "links_at", "INTEGER"], ["coins", "links_tries", "INTEGER"]]) {
      if (!this.sql.exec(`PRAGMA table_info(${table})`).toArray().some((x) => x.name === col)) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
    }
  }
  kv(k, v) {
    if (v === undefined) return this.sql.exec("SELECT v FROM kv WHERE k = ?", k).toArray()[0]?.v;
    this.sql.exec("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, String(v));
  }

  /** Once: graduated pump coins that took a fake pool before the canonical-pool rule leave the lists until their real pool trades. */
  canonFix() {
    let n = 0;
    for (const r of this.sql.exec("SELECT mint, pool FROM coins WHERE pool IS NOT NULL AND (source = 'pump' OR mint LIKE '%pump')").toArray()) {
      if (r.pool === canonicalPool(r.mint)) continue;
      this.sql.exec("UPDATE coins SET pool = NULL, price_sol = NULL, liq_sol = NULL WHERE mint = ?", r.mint);
      this.sql.exec("DELETE FROM candles WHERE mint = ?", r.mint);
      this.live.delete(r.mint);
      this.coins.delete(r.mint);
      n++;
    }
    this.listCache.clear();
    this.kv("canonFix1", n);
    console.log("canonFix", n);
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
      this.sql.exec(`INSERT INTO coins (mint, name, symbol, uri, curve, creator, orig_creator, source, created_at, first_seen, decimals, supply, init_rtok)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pump', ?, ?, 6, 1e15, ?)
        ON CONFLICT(mint) DO UPDATE SET name = excluded.name, symbol = excluded.symbol, uri = excluded.uri, curve = excluded.curve,
          orig_creator = excluded.orig_creator, created_at = excluded.created_at, init_rtok = excluded.init_rtok`,
        c.mint, c.name, c.symbol, c.uri, c.curve, c.creator, c.creator, c.t, now(), c.rt || null);
      this.coins.delete(c.mint);
      this.ensureCoin(c.mint, "pump");
      this.imageQueue.push([c.mint, c.uri]);
      this.metaQueue.add(c.mint);
    }
    for (const c of out.completes) { this.sql.exec("UPDATE coins SET complete = 1, completed_at = coalesce(completed_at, ?) WHERE mint = ?", c.t || now(), c.mint); this.coins.delete(c.mint); }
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
    if (t.source === "pump" && t.rTok != null) l.rTok = t.rTok;
    this.wallets.add(t.mint, t.user, t.side, t.sol / 1e9, t.tokens, t.t);
    this.makers.add(t.mint, t.user, t.side, t.t);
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

  /** Which venue sets a coin's price: the pump.fun curve until it completes, then the pool pump.fun migrated it into
   *  (derived from the mint, so a fake pool made first can't take over). Other coins: the PumpSwap pool holding the most SOL,
   *  where a new pool takes over only with 1.5x the main pool's SOL. */
  isMain(coin, l, t) {
    if (t.source === "pump") return true; // only pump.fun can emit these (decode.js checks the invoke stack)
    if (coin.source === "pump" && !coin.complete) return false; // still on its curve: every pool is a side pool
    if (coin.source === "pump" || coin.mint.endsWith("pump")) {
      coin.canon ??= canonicalPool(coin.mint);
      if (t.pool === coin.canon) {
        if (coin.pool !== t.pool) { coin.pool = t.pool; this.sql.exec("UPDATE coins SET pool = ? WHERE mint = ?", t.pool, coin.mint); }
        return true;
      }
      if (coin.source === "pump" || coin.pool === coin.canon) return false; // migrated from the curve: only the canonical pool counts
    }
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
    if (!this.kv("canonFix1")) await this.step(t, "canonFix", () => this.canonFix());
    try { await this.connect(); } catch (e) { this.h.error = String(e.message).replace(/api-key=[^&\s]+/g, "api-key=***"); console.error("connect", this.h.error); }
    await this.step(t, "closeMinutes", () => this.closeMinutes(t));
    await this.step(t, "pools", () => this.resolvePools());
    await this.step(t, "images", () => this.fetchImages());
    if (t - this.lastMeta >= META_EVERY) { this.lastMeta = t; await this.step(t, "meta", () => this.fetchMeta()); await this.step(t, "solUsd", () => this.refreshSolUsd()); }
    await this.step(t, "recompute", () => this.recomputeSome(t, 1500));
    if (t - (this.lastStats || 0) >= STATS_EVERY) { this.lastStats = t; await this.step(t, "stats", () => this.refreshStats()); }
    await this.step(t, "links", () => this.backfillLinks(t));
    if (t - (this.lastHolderCheck || 0) >= HOLDER_CHECK_EVERY) { this.lastHolderCheck = t; await this.step(t, "holderCheck", () => this.holderCheck(t)); }
    if (t - this.lastSlide >= 120) { this.lastSlide = t; for (const m of this.live.keys()) this.recompute.add(m); this.wallets.prune(t); this.makers.prune(t); this.tradersCache.clear(); } // windows slide with no new trades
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
    this.sums = null;
  }
  writeCandles(closed) {
    this.ctx.storage.transactionSync(() => {
      for (const c of closed) {
        this.sql.exec("INSERT INTO candles (mint, t, o, h, l, c, v, buys, sells, bv) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(mint, t) DO UPDATE SET h = max(h, excluded.h), l = min(l, excluded.l), c = excluded.c, v = v + excluded.v, buys = buys + excluded.buys, sells = sells + excluded.sells, bv = CASE WHEN bv IS NULL THEN NULL ELSE bv + excluded.bv END",
          c.mint, c.t, c.o, c.h, c.l, c.c, c.v, c.buys, c.sells, c.bv ?? 0);
        const l = this.live.get(c.mint);
        if (l) this.sql.exec("UPDATE coins SET price_sol = ?, liq_sol = ?, last_t = ?, r_tok = coalesce(?, r_tok) WHERE mint = ?", l.price, l.liqSol, l.lastT, l.rTok ?? null, c.mint);
      }
    });
  }

  // Stats from closed candles; the open minute is added at read time in summary().
  recomputeSome(t, max) {
    let n = 0;
    for (const mint of this.recompute) {
      if (n++ >= max) break;
      this.recompute.delete(mint);
      const before = this.sql.exec("SELECT t, o, h, l, c, v, bv, buys, sells FROM candles WHERE mint = ? AND t < ? ORDER BY t DESC LIMIT 1", mint, t - DAY).toArray();
      const rows = this.sql.exec("SELECT t, o, h, l, c, v, bv, buys, sells FROM candles WHERE mint = ? AND t >= ? ORDER BY t", mint, t - DAY).toArray();
      const candles = [...before, ...rows];
      if (!candles.length) continue;
      let l = this.live.get(mint);
      if (!l) {
        const c = this.sql.exec("SELECT price_sol, liq_sol, last_t, r_tok FROM coins WHERE mint = ?", mint).toArray()[0] || {};
        const last = candles[candles.length - 1];
        l = { ring: [], price: c.price_sol ?? last.c, liqSol: c.liq_sol ?? 0, lastT: c.last_t ?? last.t, first: candles[0].o, rTok: c.r_tok ?? undefined };
        this.live.set(mint, l);
      }
      const w = windows(candles, t, null);
      // Reference prices, so the live price can be compared without re-reading candles.
      const ref = {};
      for (const k of Object.keys(WINDOWS)) ref[k] = w.change[k] == null || w.priceSol == null ? null : w.priceSol / (1 + w.change[k] / 100);
      l.win = { ...w, ref, at: t, firstT: candles[0].t };
      l.spark = hourlyCloses(candles, t);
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
    await Promise.all(batch.map(([mint, uri]) => this.readMeta(mint, uri)));
  }

  /** One read of the metadata JSON gives the image and the creator's X, Telegram and website links. */
  async readMeta(mint, uri) {
    const j = await metaJson(uri);
    if (!j) { this.h.bg.links.fail++; this.sql.exec("UPDATE coins SET links_tries = coalesce(links_tries, 0) + 1 WHERE mint = ?", mint); this.coins.delete(mint); return; }
    this.h.bg.links.ok++;
    const l = Object.fromEntries(cleanMeta(j).links.map((x) => [x.kind, linkKey(x.url)]));
    this.sql.exec("UPDATE coins SET image = coalesce(?, image), x = ?, tg = ?, web = ?, links_at = ? WHERE mint = ?",
      typeof j.image === "string" ? j.image : null, l.twitter || null, l.telegram || null, l.website || null, now(), mint);
    this.coins.delete(mint);
  }

  /** Coins first seen trading never had their metadata read; read it for the ones on the lists. */
  async backfillLinks(t) {
    const bg = this.h.bg.links;
    const all = this.watched(t).filter((r) => !r._linksAt && r._linksTries < 3 && !(this.linksTried.get(r.mint) > t - 120));
    bg.due = all.length;
    const due = all.slice(0, LINKS_PER_TICK);
    if (this.linksTried.size > 5000) this.linksTried.clear();
    await Promise.all(due.map((r) => {
      this.linksTried.set(r.mint, t);
      const uri = this.ensureCoinRead(r.mint)?.uri;
      if (uri) return this.readMeta(r.mint, uri);
      bg.noUri++;
      this.metaQueue.add(r.mint); // the next DAS batch (once a minute) stores its uri; tried again after 2 minutes
    }));
  }

  /** Coins on the lists people browse: trending, near graduation, graduated today. Busiest first. */
  watched(t) {
    if (!this.sums || this.sums.at < Date.now() - 60_000) this.buildSums(t); // lists rebuild these on request; with no visitors, this does
    const live = this.sums.rows.filter((r) => t - r._lastT <= 3600);
    // each list in its own order, then taken in turns, so the top of Graduating is read as soon as the top of Trending
    const lists = [
      live.filter((r) => r.listed).sort((a, b) => b.vol.h1 - a.vol.h1),
      live.filter((r) => !r.listed && !r.complete && r.curvePct >= 50).sort((a, b) => b.curvePct - a.curvePct),
      live.filter((r) => !r.listed && r.complete && r.completedAt > t - DAY).sort((a, b) => b.completedAt - a.completedAt),
    ];
    const out = [];
    for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
    return out;
  }

  /** Creator history and reused links, for the Audit and Socials filters. */
  refreshStats() {
    const d = "coalesce(orig_creator, creator)";
    this.devStats = new Map(this.sql.exec(`SELECT ${d} AS d, count(*) AS n, sum(complete) AS g FROM coins WHERE ${d} IS NOT NULL GROUP BY ${d} HAVING n > 1 OR g > 0`).toArray().map((r) => [r.d, [r.n, r.g]]));
    this.reused = new Set(this.sql.exec(`SELECT l FROM (SELECT mint, x AS l FROM coins WHERE x IS NOT NULL UNION ALL SELECT mint, tg FROM coins WHERE tg IS NOT NULL
      UNION ALL SELECT mint, web FROM coins WHERE web IS NOT NULL) GROUP BY l HAVING count(DISTINCT mint) > 1`).toArray().map((r) => r.l));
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
      this.sql.exec(`UPDATE coins SET name = coalesce(name, ?), symbol = coalesce(symbol, ?), image = coalesce(image, ?), uri = coalesce(uri, ?), decimals = ?, supply = ?,
          update_auth = ?, mint_auth = ?, freeze_auth = ?, mutable = ?, meta_at = ? WHERE mint = ?`,
        a.name ?? null, a.symbol ?? null, a.image ?? null, a.uri ?? null, a.decimals ?? 6, a.supply ?? null, a.updateAuthority ?? null, a.mintAuthority ?? null, a.freezeAuthority ?? null, a.mutable ? 1 : 0, now(), mint);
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
    const change = {}, vol = {}, volSol = {}, txns = {}, buyVol = {}, sellVol = {}, makers = {};
    const counts = this.makers.counts(mint, t);
    for (const [k, secs] of Object.entries(WINDOWS)) {
      const inWin = !!w; // windows slide every 2 minutes (alarm), so they are at most that stale
      // A change needs a real starting price: a candle from before the window, or the coin's launch inside it.
      // A coin we only started watching mid-life has neither for long windows, so it shows no change rather than a wrong one.
      const launched = c.created_at && c.created_at >= t - secs;
      const ref = w && (w.firstT < t - secs || launched) ? w.ref[k] : launched ? l.first : null;
      change[k] = ref ? (l.price / ref - 1) * 100 : null;
      volSol[k] = (inWin ? w.volSol[k] : 0) + (open?.v || 0);
      vol[k] = volSol[k] * usd;
      buyVol[k] = ((inWin ? w.buyVolSol[k] : 0) + (open?.bv || 0)) * usd;
      sellVol[k] = ((inWin ? w.sellVolSol[k] : 0) + (open ? open.v - open.bv : 0)) * usd;
      makers[k] = counts[k].makers;
      txns[k] = { buys: (inWin ? w.txns[k].buys : 0) + (open?.buys || 0), sells: (inWin ? w.txns[k].sells : 0) + (open?.sells || 0) };
    }
    const rs = { vol1h: Math.round(volSol.h1 * 1e9), buys1h: txns.h1.buys, sells1h: txns.h1.sells, liq: Math.round((l.liqSol || 0) * 1e9) };
    const k = 10 ** (c.decimals ?? 6);
    const devs = new Set([c.creator, c.orig_creator].filter(Boolean));
    const entries = this.wallets.entries(mint), churn = churnShare(entries?.values());
    const early = c.created_at && c.created_at >= this.wallets.since(t) ? earlyHold(entries, devs, c.created_at, c.supply) : null; // only when watched since launch
    const launcher = c.orig_creator || c.creator, ds = launcher ? this.devStats?.get(launcher) || [1, c.complete ? 1 : 0] : null;
    const curvePct = c.complete ? 100 : c.source === "pump" && l.rTok != null ? Math.min(100, Math.max(0, 100 * (1 - l.rTok / (c.init_rtok || CURVE_TOK)))) : null;
    return {
      mint, name: c.name || null, symbol: c.symbol || null, image: c.image || null, source: c.source, complete: !!c.complete,
      createdAt: c.created_at || null, firstSeen: c.first_seen, priceSol: l.price * k, priceUsd: l.price * k * usd, mcapUsd: c.supply ? l.price * c.supply * usd : l.price * k * 1e9 * usd, liqUsd: (l.liqSol || 0) * 2 * usd,
      change, vol, txns, score: trendScore(rs), listed: listed(rs), profile: this.hasProfile(mint),
      makers, curvePct, top10Pct: c.top10 ?? null, devPct: c.dev_pct ?? early?.devPct ?? null, sniperPct: early?.sniperPct ?? null,
      botPct: churn == null ? null : churn * 100, devCoins: ds?.[0] ?? null, devGrads: ds?.[1] ?? null,
      revoked: c.meta_at ? !c.mint_auth && !c.freeze_auth : c.source === "pump" ? true : null, // pump.fun mints are made without either
      links: c.links_at ? { x: c.x || null, telegram: c.tg || null, website: c.web || null } : null,
      originalLinks: c.links_at ? ![c.x, c.tg, c.web].some((l) => l && this.reused?.has(l)) : null, spark: l.spark ? [...l.spark, l.price].map((p) => p * k * usd) : [], completedAt: c.complete ? c.completed_at || null : undefined,
      _rules: rs, _lastT: l.lastT || 0, _churn: churn, _top10At: c.top10_at || 0, _linksAt: c.links_at || 0, _linksTries: c.links_tries || 0, _buyVol: buyVol, _sellVol: sellVol, _counts: counts,
    };
  }

  // Coins first seen before uri was stored get it from Helius once, on the first request.
  async metaUri(mint) {
    const c = this.ensureCoinRead(mint);
    if (!c || c.uri) return c?.uri || null;
    const uri = (await assetsBatch(this.env, [mint]).catch(() => new Map())).get(mint)?.uri;
    if (uri) { this.sql.exec("UPDATE coins SET uri = ? WHERE mint = ?", uri, mint); this.coins.delete(mint); }
    return uri || null;
  }

  imageUrl(mint) {
    return this.ensureCoinRead(mint)?.image || null;
  }

  hasProfile(mint) {
    this.profileSet ??= new Set(this.sql.exec("SELECT mint FROM profiles").toArray().map((r) => r.mint));
    return this.profileSet.has(mint);
  }

  /** Tab order is cached 3 s per tab and window; filters run per request on the cached order. mints = exactly those coins, in order. */
  /** Every live coin's summary once, judged by the fake-coin filter; tabs hold references to these rows. */
  buildSums(t) {
    const rows = [...this.live.keys()].map((m) => this.summary(m, t)).filter(Boolean);
    for (const r of rows) r.suspect = suspectSelf(r);
    this.owners = tickerOwners(rows);
    for (const r of rows) this.markCopy(r);
    this.sums = { at: Date.now(), rows };
  }
  markCopy(r) {
    const owner = this.owners?.get(tickerKey(r.symbol));
    if (owner && owner !== r.mint) { r.suspect.push("copy"); r.copyOf = owner; }
  }
  /** One coin judged outside a list build (coin page, search, watchlist), against the last build's ticker owners. */
  judged(s) {
    if (!s) return s;
    if (!this.owners) this.buildSums(now());
    s.suspect = suspectSelf(s);
    this.markCopy(s);
    return s;
  }

  list({ tab = "trending", window = "h24", limit = 50, offset = 0, filters = {}, mints = null }) {
    const t = now();
    const meta = { solUsd: this.solUsd, updatedAt: t };
    if (mints) {
      const coins = mints.map((m) => this.judged(this.summary(m, t))).filter(Boolean).map(strip);
      return { coins, total: coins.length, ...meta };
    }
    // Only volume and gainers order by the window; the other tabs share one entry for every window.
    const key = tab === "volume" || tab === "gainers" ? `${tab}:${window}` : tab;
    let all = this.listCache.get(key);
    if (!all || all.at < Date.now() - 3000) {
      if (!this.sums || this.sums.at < Date.now() - 3000) this.buildSums(t);
      let rows = this.sums.rows;
      if (tab === "trending") rows = rows.filter((r) => r.listed).sort((a, b) => compareRank({ mint: a.mint, stats: a._rules }, { mint: b.mint, stats: b._rules }));
      else if (tab === "new") rows = rows.filter((r) => r.createdAt).sort((a, b) => b.createdAt - a.createdAt || (a.mint < b.mint ? -1 : 1));
      else if (tab === "volume") rows = [...rows].sort((a, b) => b.vol[window] - a.vol[window]);
      else if (tab === "gainers") rows = rows.filter((r) => r.listed && r.change[window] != null).sort((a, b) => b.change[window] - a.change[window]);
      else if (tab === "graduating") rows = rows.filter((r) => !r.complete && r.source === "pump" && r.curvePct != null && t - r._lastT <= 3600).sort((a, b) => b.curvePct - a.curvePct || (a.mint < b.mint ? -1 : 1));
      else if (tab === "graduated") rows = rows.filter((r) => r.complete).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0) || (a.mint < b.mint ? -1 : 1));
      all = { at: Date.now(), rows };
      this.listCache.set(key, all);
    }
    const f = filters;
    const ranges = RANGES.map((s) => [GET[s.k], f["min" + s.k], f["max" + s.k]]).filter(([, lo, hi]) => lo != null || hi != null);
    const flags = FLAGS.filter((x) => f[x.k] && FLAG_OK[x.k]).map((x) => FLAG_OK[x.k]);
    const rows = all.rows.filter((r) => {
      if (!f.suspect && r.suspect.length) return false; // fake-coin filter, on unless asked off
      for (const [get, lo, hi] of ranges) { const v = get(r, window, t); if (v == null || !(lo == null || v >= lo) || !(hi == null || v <= hi)) return false; }
      for (const ok of flags) if (!ok(r)) return false;
      if (f.venue) { const onCurve = r.source === "pump" && !r.complete; if ((f.venue === "curve") !== onCurve) return false; }
      if (f.launch && (f.launch === "pump") !== (r.source === "pump")) return false;
      if (f.q || f.ex) {
        const hay = ((r.name || "") + " " + (r.symbol || "")).toLowerCase();
        if (f.q && !f.q.some((w) => hay.includes(w))) return false;
        if (f.ex?.some((w) => hay.includes(w))) return false;
      }
      return true;
    });
    const hidden = f.suspect ? 0 : all.rows.reduce((n, r) => n + (r.suspect.length > 0), 0); // before the user's own filters
    return { coins: rows.slice(offset, offset + limit).map(strip), total: rows.length, hidden, ...meta };
  }

  search(q) {
    q = String(q || "").trim().slice(0, 64);
    if (!q) return { coins: [] };
    // No ESCAPE clause, so SQLite uses the NOCASE indexes (EXPLAIN: MULTI-INDEX OR); wildcards are dropped instead.
    const like = q.replace(/[%_]/g, "") + "%";
    const mints = this.sql.exec("SELECT mint FROM coins WHERE mint = ? OR symbol LIKE ? OR name LIKE ? LIMIT 200", q, like, like).toArray().map((r) => r.mint);
    const t = now();
    const rows = mints.map((m) => this.judged(this.summary(m, t))).filter(Boolean).sort((a, b) => (a.suspect.length > 0) - (b.suspect.length > 0) || b.vol.h24 - a.vol.h24).slice(0, 20); // coins the filter trusts first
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
    if (s) this.judged(s);
    const fmt = (n) => "$" + (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "K" : Math.round(n));
    for (const id of s?.suspect || []) {
      const tx = s.txns.h1.buys + s.txns.h1.sells;
      const text = { seeded: "Its pool holds more than half the supply, so whoever made the pool seeded it. Fake copies are made this way.",
        dust: s.vol.h1 > 20_000 && s.liqUsd < 2_000 ? `${fmt(s.vol.h1)} traded in the last hour on ${fmt(s.liqUsd)} of liquidity: bots trading with themselves.`
          : `Its pool holds only ${fmt(s.liqUsd || 0)}, so its price and market cap mean nothing.`,
        wash: `${tx.toLocaleString("en-US")} trades in the last hour from only ${s.makers.h1} wallets.`,
        copy: "Another coin with this ticker has more liquidity. This one may be a copy.",
        holders: `Its 10 biggest holders own ${Math.round(s.top10Pct)}% of the supply, not counting the curve or pool.`,
        churn: `${Math.round(s._churn * 100)}% of its volume comes from wallets that buy and sell the same amount over and over.` }[id];
      flags.push({ id, level: "warn", text, ...(id === "copy" ? { copyOf: s.copyOf } : {}) });
    }
    const stats = s ? Object.fromEntries(Object.keys(WINDOWS).map((k) => [k, { buys: s.txns[k].buys, sells: s.txns[k].sells, buyVolUsd: s._buyVol[k], sellVolUsd: s._sellVol[k], ...s._counts[k] }])) : null;
    const entries = this.wallets.entries(mint);
    let boughtTok = 0, soldTok = 0, devSells = 0;
    for (const w of new Set([c.creator, c.orig_creator])) { const e = w && entries?.get(w); if (e) { boughtTok += e.bTok; soldTok += e.sTok; devSells += e.sells; } }
    if (devSells) flags.push({ id: "devSold", level: "warn", text: boughtTok > 0 ? `The creator has sold ${Math.min(100, Math.round((soldTok / boughtTok) * 100))}% of what they bought in the time we've watched.` : "The creator has sold in the time we've watched." });
    const base = s ? strip(s) : { mint, name: c.name, symbol: c.symbol, image: c.image, source: c.source, complete: !!c.complete, createdAt: c.created_at || null, firstSeen: c.first_seen };
    return {
      coin: { ...base, stats, decimals: c.decimals ?? 6, supply: c.supply ?? null, creator: c.creator || null, origCreator: c.orig_creator || null, updateAuthority: c.update_auth || null,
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

  trades(mint, maker = null) {
    const l = this.live.get(mint);
    const c = this.ensureCoinRead(mint);
    const k = 10 ** (c?.decimals ?? 6), u = this.solUsd;
    const ring = (l?.ring || []).filter((x) => !maker || x.user === maker);
    return { trades: ring.reverse().map((x) => ({ sig: x.sig, t: x.t, side: x.side, sol: x.sol, tokens: x.tokensRaw / k, priceUsd: x.priceRaw * k * u, user: x.user, dev: isDev(c, x.user) })) };
  }

  /** Top 50 wallets by traded USD over the span the wallet stats cover. Null for a coin we have never seen. */
  traders(mint) {
    const c = this.ensureCoinRead(mint);
    if (!c) return null;
    const hit = this.tradersCache.get(mint);
    if (hit && hit.at > Date.now() - TRADERS_TTL) return hit.r;
    const k = 10 ** (c.decimals ?? 6), u = this.solUsd;
    const rows = [...(this.wallets.entries(mint) || [])].map(([wallet, e]) => ({
      wallet, buys: e.buys, sells: e.sells, boughtSol: e.bSol, soldSol: e.sSol, boughtUsd: e.bSol * u, soldUsd: e.sSol * u,
      tokensBought: e.bTok / k, tokensSold: e.sTok / k, netUsd: (e.sSol - e.bSol) * u, firstT: e.first, lastT: Math.max(e.lastBuy, e.lastSell), dev: isDev(c, wallet),
    }));
    rows.sort((a, b) => b.boughtUsd + b.soldUsd - (a.boughtUsd + a.soldUsd));
    const top = rows.slice(0, 50);
    // since = where the returned totals start: the complete span, or earlier if a wallet's totals reach back further.
    const r = { traders: top, since: Math.min(this.wallets.since(now()), ...top.map((x) => x.firstT)) };
    this.tradersCache.set(mint, { at: Date.now(), r });
    if (this.tradersCache.size > 200) this.tradersCache.delete(this.tradersCache.keys().next().value);
    return r;
  }

  /** Top 20 token accounts with owners, cached 60 s per coin (the promise is cached, so a refresh storm is one RPC round). */
  async holders(mint) {
    const c = this.ensureCoinRead(mint);
    if (!c) return { status: 404, error: "We haven't seen this coin trade yet." };
    let h = this.holderCache.get(mint);
    if (!h || h.at < Date.now() - HOLDERS_TTL) {
      const t0 = Date.now();
      this.holderFetches = this.holderFetches.filter((x) => x > t0 - 60_000);
      if (this.holderFetches.length >= HOLDERS_BUDGET) { // over budget: a stale answer if we have one
        if (h) { try { return await h.p; } catch {} }
        return { status: 503, error: "Holder data is busy, try again in a minute." };
      }
      this.holderFetches.push(t0);
      h = { at: Date.now(), p: this.fetchHolders(c) };
      this.holderCache.set(mint, h);
      h.p.catch(() => { if (this.holderCache.get(mint) === h) this.holderCache.delete(mint); });
      if (this.holderCache.size > 200) this.holderCache.delete(this.holderCache.keys().next().value);
    }
    try { return await h.p; } catch (e) {
      console.error("holders", String(e.message).replace(/api-key=[^&\s]+/g, "api-key=***"));
      return { status: 502, error: "We couldn't read the holders from the network just now. Try again in a minute." };
    }
  }
  /** Reads the holders of one listed coin, never-read and busiest first, and keeps its top-10 and dev shares. */
  async holderCheck(t) {
    // skip coins another rule already hides (their holders change nothing) and coins tried in the last 10 minutes,
    // so one coin the RPC keeps failing on can't block the queue
    const due = this.watched(t).filter((r) => !r.suspect.some((x) => x !== "holders") && !(r._top10At > t - HOLDER_RECHECK) && !(this.holderTried.get(r.mint) > t - 600))
      .sort((a, b) => (a._top10At ? 1 : 0) - (b._top10At ? 1 : 0)); // never read first; stable, so busiest first within each
    const bg = this.h.bg.holders;
    bg.due = due.length;
    if (!due.length) return;
    const c = this.ensureCoinRead(due[0].mint);
    if (this.holderTried.size > 5000) this.holderTried.clear();
    this.holderTried.set(c.mint, t);
    const h = { at: Date.now(), p: this.fetchHolders(c) };
    this.holderCache.set(c.mint, h);
    try { await h.p; bg.ok++; } catch (e) { this.holderCache.delete(c.mint); bg.fail++; bg.err = String(e?.message || e).replace(/api-key=[^&\s]+/g, "api-key=***").slice(0, 120); }
  }

  keepHolders(mint, pct, devPct) {
    this.sql.exec("UPDATE coins SET top10 = ?, top10_at = ?, dev_pct = ? WHERE mint = ?", pct, now(), devPct, mint);
    this.coins.delete(mint);
    if (this.sums) for (const r of this.sums.rows) if (r.mint === mint) { r.top10Pct = pct; r.devPct = devPct; r._top10At = now(); r.suspect = suspectSelf(r); this.markCopy(r); }
    this.listCache.clear();
  }

  async fetchHolders(c) {
    const [big, sup] = await Promise.all([rpc(this.env, "getTokenLargestAccounts", [c.mint]), c.supply ? null : rpc(this.env, "getTokenSupply", [c.mint])]);
    const accts = (big?.value || []).slice(0, 20);
    const accounts = accts.length ? (await rpc(this.env, "getMultipleAccounts", [accts.map((a) => a.address), { encoding: "jsonParsed" }]))?.value || [] : [];
    const dec = sup?.value?.decimals ?? c.decimals ?? 6, supply = Number(sup?.value?.amount) || c.supply || 0;
    const curve = c.curve || (c.source === "pump" ? await bondingCurve(c.mint) : null); // coins first seen trading have no CreateEvent
    const holders = accts.map((a, i) => {
      const owner = accounts[i]?.data?.parsed?.info?.owner ?? null;
      const amount = Number(a.amount) / 10 ** dec;
      return { owner, account: a.address, amount, pct: supply ? (Number(a.amount) / supply) * 100 : 0, label: owner && owner === curve ? "curve" : owner && owner === c.pool ? "pool" : null };
    });
    const top10Pct = holders.filter((x) => !x.label).slice(0, 10).reduce((n, x) => n + x.pct, 0);
    const devPct = holders.filter((x) => x.owner && (x.owner === c.creator || x.owner === c.orig_creator)).reduce((n, x) => n + x.pct, 0); // 0 when not in the top 20
    if (supply && accts.length) this.keepHolders(c.mint, top10Pct, devPct);
    return { holders, top10Pct, supply: supply / 10 ** dec, at: now() };
  }

  health() {
    const t = now();
    const m = this.h.minuteEvents;
    return {
      connected: this.h.connected, lastEventAt: this.h.lastEventAt, lagSec: this.h.lastEventAt ? t - this.h.lastEventAt : null,
      eventsPerMin: m.length > 1 ? Math.round(((m[m.length - 1][1] - m[0][1]) * 60) / Math.max(1, m[m.length - 1][0] - m[0][0])) : 0,
      tradesPerMin: m.length > 1 ? Math.round(((m[m.length - 1][2] - m[0][2]) * 60) / Math.max(1, m[m.length - 1][0] - m[0][0])) : 0,
      coinsTracked: this.live.size, startedAt: this.h.startedAt, openMinutes: this.minutes.size(), pendingPools: this.pending.size,
      metaQueue: this.metaQueue.size, makersWindow: this.makers.window(t), makerEntries: this.makers.size, tradersWindow: this.wallets.window(t), walletEntries: this.wallets.size, solUsd: this.solUsd, dropped: this.h.dropped, background: this.h.bg, error: this.h.error || null,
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
    // not an authority: it may still sign as a holder of 0.1%+, read on chain now (2 RPC calls, only for a valid signature)
    let holding;
    if (!roles.some(([, a]) => a === body.signer)) {
      try { holding = await this.holding(mint, body.signer); } catch { return { status: 502, error: "We couldn't read this wallet's balance just now. Try again in a minute." }; }
    }
    const r = await verifyProfile(body, roles.map(([, a]) => a), prev, now(), holding);
    if (!r.ok) return { status: r.status, error: r.error };
    // Another save may have landed while we awaited; re-check against the stored one, with no await before the write.
    const latest = this.sql.exec("SELECT issued FROM profiles WHERE mint = ?", mint).toArray()[0]?.issued || 0;
    if (!(r.profile.issued > latest)) return { status: 403, error: "A newer update for this coin is already saved." };
    const role = roles.find(([, a]) => a === r.profile.signer)?.[0];
    const profile = { ...r.profile, role: role || "holder", ...(role ? {} : { holdingPct: pctOf(holding) }) };
    this.sql.exec("INSERT INTO profiles (mint, json, banner, issued) VALUES (?, ?, ?, ?) ON CONFLICT(mint) DO UPDATE SET json = excluded.json, banner = excluded.banner, issued = excluded.issued",
      mint, JSON.stringify(profile), r.bannerBytes || null, profile.issued);
    this.profileSet?.add(mint);
    return { status: 200, profile };
  }

  /** A wallet's balance of a coin and the coin's supply, raw units as BigInts, from the chain. Token-2022 included. */
  async holding(mint, wallet) {
    const [accts, sup] = await Promise.all([
      rpc(this.env, "getTokenAccountsByOwner", [wallet, { mint }, { encoding: "jsonParsed" }]),
      rpc(this.env, "getTokenSupply", [mint]),
    ]);
    if (!sup?.value?.amount) throw new Error("no supply");
    const balance = (accts?.value || []).reduce((n, a) => n + BigInt(a.account?.data?.parsed?.info?.tokenAmount?.amount || "0"), 0n);
    return { balance, supply: BigInt(sup.value.amount) };
  }

  /** For the list page: can this wallet sign this coin's profile, and as what. */
  async signer(mint, wallet) {
    const c = this.ensureCoinRead(mint);
    if (!c) return null;
    const role = [["creator", c.creator], ["creator", c.orig_creator], ["updateAuthority", c.update_auth], ["mintAuthority", c.mint_auth]].find(([, a]) => a && a === wallet)?.[0];
    if (role && !SHARED_AUTHORITIES.has(wallet)) return { role, canSign: true };
    const h = await this.holding(mint, wallet);
    return { role: "holder", holdingPct: pctOf(h), needPct: HOLDER_BPS / 100, canSign: mayEdit(wallet, [], h.balance, h.supply) };
  }

  // Cron pokes this so a fresh deploy starts streaming within a minute.
  async poke() {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 100);
    return this.health();
  }
}

// How each range filter in public/js/filterspec.js reads a coin summary. null = unknown, which never passes.
export const GET = {
  Liq: (r) => r.liqUsd, Mcap: (r) => r.mcapUsd, Vol: (r, w) => r.vol[w], Net: (r, w) => r._buyVol[w] - r._sellVol[w],
  Txns: (r, w) => r.txns[w].buys + r.txns[w].sells, Buys: (r, w) => r.txns[w].buys, Sells: (r, w) => r.txns[w].sells, Makers: (r, w) => r.makers[w],
  Change: (r, w) => r.change[w], Curve: (r) => r.curvePct, Age: (r, w, t) => (r.createdAt ? (t - r.createdAt) / 60 : null),
  Grad: (r, w, t) => (r.completedAt ? (t - r.completedAt) / 60 : null), Top10: (r) => r.top10Pct, Dev: (r) => r.devPct, Snipers: (r) => r.sniperPct,
  Bot: (r) => r.botPct, DevCoins: (r) => r.devCoins, DevGrads: (r) => r.devGrads,
};
const FLAG_OK = {
  revoked: (r) => r.revoked === true, profile: (r) => r.profile,
  social: (r) => !!(r.links && (r.links.x || r.links.telegram || r.links.website)), x: (r) => !!r.links?.x, tg: (r) => !!r.links?.telegram, web: (r) => !!r.links?.website,
  original: (r) => r.originalLinks === true && !!(r.links.x || r.links.telegram || r.links.website),
};

const pctOf = (h) => (h && h.supply > 0n ? Number((h.balance * 1_000_000n) / h.supply) / 10_000 : 0); // %, 4 decimals

function strip(s) {
  return Object.fromEntries(Object.entries(s).filter(([k, v]) => k[0] !== "_" && v !== undefined));
}
const isDev = (c, wallet) => !!c && !!wallet && (wallet === c.creator || wallet === c.orig_creator);
