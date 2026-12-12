// Shared by every page: where data comes from (the live API, or sample data on localhost), number formats, icons,
// coin avatars, the watchlist, copy buttons, and the profile signing helpers.

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/** Small element builder. "text" is always set as textContent; "html" is for our own constant markup (icons) only. */
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k === "html") n.innerHTML = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
}

// ---------- data source ----------
const params = new URLSearchParams(location.search);
export let sample = null; // the mock module, set only on localhost when the live API isn't answering, or with ?mock=1
let skewMs = 0;
let booting;

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Live API if /api/health answers with real health JSON, otherwise sample data, clearly labelled. */
export const boot = () => (booting ||= start());
async function start() {
  if (params.get("mock") !== "1") {
    try {
      const r = await fetch("/api/health", { cache: "no-store" });
      const h = r.ok ? await r.json() : null;
      if (h && typeof h.connected === "boolean") { noteClock(r); return { live: true, health: h }; }
    } catch { /* falls through */ }
    // Only a local static server (no Worker) falls back to sample data; a real outage shows real errors, never fake prices.
    if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return { live: true, health: null };
  }
  sample = await import("/mock.js");
  await sample.start();
  showSampleBar();
  return { live: false, health: null };
}

function noteClock(r) {
  const d = Date.parse(r.headers.get("date") || "");
  if (d) skewMs = d - Date.now();
}
/** Unix seconds on the server's clock (from the Date header), so ages and signatures don't depend on the local clock. */
export const serverNow = () => Math.floor((Date.now() + skewMs) / 1000);

export async function api(path, init) {
  await boot();
  if (sample) return sample.api(path, init);
  let r;
  try { r = await fetch(path, init); } catch { throw new ApiError(0, "Can't reach opendex. Check your connection."); }
  noteClock(r);
  if (path.endsWith("/banner")) {
    if (!r.ok) throw new ApiError(r.status, "No banner.");
    return new Uint8Array(await r.arrayBuffer());
  }
  const body = (r.headers.get("content-type") || "").includes("json") ? await r.json().catch(() => null) : null;
  if (!r.ok) throw new ApiError(r.status, body?.error || `opendex answered ${r.status}. Try again in a moment.`);
  return body;
}

function showSampleBar() {
  const forced = params.get("mock") === "1";
  const live = new URL(location.href);
  live.searchParams.delete("mock");
  const bar = el("div", { class: "sample", role: "note" },
    el("b", { text: "Sample data. " }),
    forced ? "Real coin names with simulated prices and trades, because the address has ?mock=1. " : "The live indexer isn't answering on this machine, so these are real coin names with simulated prices and trades. ",
    forced ? el("a", { href: live.pathname + live.search, text: "Use live data" }) : null);
  const main = $(".main");
  main ? main.prepend(bar) : document.body.prepend(bar);
}

/** Run fn now and every ms after it finishes, until signal aborts; pauses while the tab is hidden. */
export function every(ms, fn, signal) {
  let t, busy = false;
  const run = async () => {
    clearTimeout(t);
    if (busy || signal?.aborted) return;
    if (!document.hidden) { busy = true; try { await fn(); } catch { /* the caller shows its own errors */ } finally { busy = false; } }
    if (!signal?.aborted) t = setTimeout(run, ms);
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) run(); }, { signal });
  signal?.addEventListener("abort", () => clearTimeout(t));
  run();
  return run;
}

// ---------- formats ----------
const SUB = "₀₁₂₃₄₅₆₇₈₉";
const subDigits = (n) => String(n).replace(/\d/g, (d) => SUB[d]);

/** Token prices: 4 significant digits; 4+ zeros after the point fold into a subscript count, so 0.0000123 reads 0.0₄123. */
export function price(n, unit = "$") {
  if (n == null || !Number.isFinite(n)) return "";
  if (n === 0) return unit + "0";
  if (n >= 1000) return unit + Math.round(n).toLocaleString("en-US");
  if (n >= 1) return unit + n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 2 : 4 });
  const [m, e] = n.toExponential(3).split("e"); // 0.0000123 → "1.230", "-5"
  const zeros = -Number(e) - 1; // zeros between the point and the first digit
  if (zeros < 0) return unit + "1";
  const digits = m.replace(".", "").replace(/0+$/, "");
  return zeros >= 4 ? `${unit}0.0${subDigits(zeros)}${digits}` : `${unit}0.${"0".repeat(zeros)}${digits}`;
}
export const priceSol = (n) => (n == null ? "" : price(n, "") + " SOL");

function compact(n) {
  const a = Math.abs(n);
  // three significant figures: 1.24M, 12.3K, 237K. Thresholds sit just under each step so 999,960 reads 1M, not 1000K;
  // the + drops trailing zeros (1.00B → 1B)
  for (const [d, u] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (a >= d * 0.9995) return +(n / d).toFixed(a >= d * 99.95 ? 0 : a >= d * 9.995 ? 1 : 2) + u;
  return null;
}
/** $12.3K, $1.24M; small amounts keep cents. */
export function usd(n) {
  if (n == null || !Number.isFinite(n)) return "";
  if (n === 0) return "$0";
  const c = compact(n);
  if (c) return (n < 0 ? "-$" + c.slice(1) : "$" + c);
  const a = Math.abs(n), s = n < 0 ? "-$" : "$";
  return s + (a >= 10 ? Math.round(a) : a.toFixed(2));
}
export function count(n) {
  if (n == null || !Number.isFinite(n)) return "";
  return Math.abs(n) >= 1e5 ? compact(n) : Math.round(n).toLocaleString("en-US");
}
export function amount(n) {
  if (n == null || !Number.isFinite(n)) return "";
  return compact(n) || (n >= 10 ? Math.round(n).toLocaleString("en-US") : String(+n.toPrecision(3)));
}
export function sol(n) {
  if (n == null || !Number.isFinite(n)) return "";
  if (n >= 1000) return Math.round(n).toLocaleString("en-US");
  if (n >= 10) return n.toFixed(1);
  if (n >= 0.01) return n.toFixed(2);
  return String(+n.toPrecision(2));
}
/** "+12.3%" / "−4.0%"; empty when the window has no earlier price. Returns [text, class]. */
export function pct(n) {
  if (n == null || !Number.isFinite(n)) return ["", "flat"];
  const a = Math.abs(n);
  const body = a >= 10000 ? compact(a) : a >= 100 ? String(Math.round(a)) : a.toFixed(1); // no thousands comma: "+1066%" fits a narrow column
  if (body === "0.0") return ["0.0%", "flat"];
  return [(n > 0 ? "+" : "−") + body + "%", n > 0 ? "up" : "down"];
}
export function age(sec) {
  if (sec == null || !Number.isFinite(sec)) return "";
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return sec + "s";
  if (sec < 3600) return Math.floor(sec / 60) + "m";
  if (sec < 86400) return Math.floor(sec / 3600) + "h";
  if (sec < 86400 * 60) return Math.floor(sec / 86400) + "d";
  if (sec < 86400 * 365) return Math.floor(sec / (86400 * 30)) + "mo";
  return Math.floor(sec / (86400 * 365)) + "y";
}
/** "Dec 7, 08:31:16" in the reader's time zone. */
export const when = (t) => new Date(t * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const short = (a, n = 4) => (a && a.length > n * 2 + 1 ? a.slice(0, n) + "…" + a.slice(-n) : a || "");
export const isMint = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
export const WINS = ["m5", "h1", "h6", "h24"];
export const WIN_LABEL = { m5: "5M", h1: "1H", h6: "6H", h24: "24H" };
export const WIN_SEC = { m5: 300, h1: 3600, h6: 21600, h24: 86400 };
/** A coin's display symbol: metadata can be missing for a few seconds after a coin is created. */
export const symbolOf = (c) => (c.symbol || "").trim() || short(c.mint);
/** The name, unless it only repeats the symbol ("Fartcoin Fartcoin" says it once). */
export const nameOf = (c) => { const n = (c.name || "").trim(); return n.toLowerCase() === symbolOf(c).toLowerCase() ? "" : n; };
/** Trading on its pump.fun curve (the indexer saw it there and it hasn't graduated); otherwise its PumpSwap pool. */
export const onCurve = (c) => c.source === "pump" && !c.complete;

/** Text nodes marked data-t show "how long ago" and are refreshed every second by one timer. */
export function ago(t, suffix = "") {
  const n = el("span", { class: "ago", "data-t": t, "data-s": suffix, title: t ? when(t) : null, text: t ? age(serverNow() - t) + suffix : "" });
  return n;
}
setInterval(() => {
  const now = serverNow();
  for (const n of document.querySelectorAll(".ago[data-t]")) {
    const t = Number(n.dataset.t);
    if (!t) continue;
    const v = age(now - t) + (n.dataset.s || "");
    if (n.textContent !== v) n.textContent = v;
  }
}, 1000);
// one-shot highlights come off when they finish, or moving a row would replay them
document.addEventListener("animationend", (e) => e.target.classList?.remove("fresh", "fl-up", "fl-dn"));

// ---------- icons: Lucide (ISC licence, lucide.dev), 1.5px stroke ----------
const P = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  ext: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  link: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  badge: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
  scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  github: '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  circle: '<circle cx="12" cy="12" r="9"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  sprout: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  cap: '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  trend: '<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  candles: '<path d="M9 5v4"/><rect width="4" height="6" x="7" y="9" rx="1"/><path d="M9 15v2"/><path d="M17 3v2"/><rect width="4" height="8" x="15" y="5" rx="1"/><path d="M17 13v3"/><path d="M3 3v16a2 2 0 0 0 2 2h16"/>',
  cols: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="M15 3v18"/>',
  plus: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/><path d="M12 8v8"/>',
  menu: '<path d="M4 12h16"/><path d="M4 6h16"/><path d="M4 18h16"/>',
  collapse: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/>',
  expand: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/>',
  sliders: '<path d="M21 4h-7"/><path d="M10 4H3"/><path d="M21 12h-9"/><path d="M8 12H3"/><path d="M21 20h-5"/><path d="M12 20H3"/><path d="M14 2v4"/><path d="M8 10v4"/><path d="M16 18v4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  arrowDown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  arrowUp: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/>',
  filter: '<path d="M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z"/>',
  swap: '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
};
export const icon = (name, size = 16, stroke = 1.5) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;

// Brand marks for the profile links: Simple Icons (CC0, simpleicons.org), drawn filled.
const B = {
  x: "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z",
  telegram: "M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z",
  discord: "M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z",
};
export const brand = (name, size = 14) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${B[name]}"/></svg>`;
/** SOL written as Solana's mark (one colour, from its brand kit), set inline after an amount in place of the word. */
export const solMark = (size = 11) => el("span", { class: "solm", role: "img", "aria-label": "SOL", title: "SOL",
  html: `<svg width="${size}" height="${Math.round((size * 88) / 101)}" viewBox="0 0 101 88" fill="currentColor" aria-hidden="true"><path d="M100.5 69.4L83.8 86.8C83.4 87.2 83 87.5 82.5 87.7C82 87.9 81.5 88 81 88H1.9C1.6 88 1.2 87.9 0.9 87.7C0.6 87.5 0.3 87.2 0.2 86.9C0 86.5 0 86.2 0 85.8C0.1 85.4 0.3 85.1 0.5 84.8L17.2 67.4C17.6 67 18 66.7 18.5 66.5C19 66.3 19.5 66.2 20 66.2H99.1C99.4 66.2 99.8 66.3 100.1 66.5C100.4 66.7 100.7 67 100.8 67.3C101 67.7 101 68.1 101 68.4C100.9 68.8 100.7 69.1 100.5 69.4ZM83.8 34.3C83.4 33.9 83 33.6 82.5 33.4C82 33.2 81.5 33.1 81 33.1H1.9C1.6 33.1 1.2 33.2 0.9 33.4C0.6 33.6 0.3 33.9 0.2 34.2C0 34.6 0 34.9 0 35.3C0.1 35.7 0.3 36 0.5 36.3L17.2 53.7C17.6 54.1 18 54.4 18.5 54.6C19 54.8 19.5 54.9 20 54.9H99.1C99.4 54.9 99.8 54.8 100.1 54.6C100.4 54.4 100.7 54.1 100.8 53.8C101 53.4 101 53.1 101 52.7C100.9 52.3 100.7 52 100.5 51.7L83.8 34.3ZM1.9 21.8H81C81.5 21.8 82 21.7 82.5 21.5C83 21.3 83.4 21 83.8 20.6L100.5 3.2C100.7 2.9 100.9 2.6 101 2.2C101 1.8 101 1.5 100.8 1.1C100.7 0.8 100.4 0.5 100.1 0.3C99.8 0.1 99.4 0 99.1 0L20 0C19.5 0 19 0.1 18.5 0.3C18 0.5 17.6 0.8 17.2 1.2L0.5 18.6C0.3 18.9 0.1 19.2 0 19.6C0 19.9 0 20.3 0.2 20.7C0.3 21 0.6 21.3 0.9 21.5C1.2 21.7 1.6 21.8 1.9 21.8Z"/></svg>` });

// ---------- avatars, curve ring, sparkline ----------
/** The coin's image, or its first letter on a neutral disc when it has none or the image fails. */
export function avatar(c) {
  const letter = ([...(c.symbol || c.name || "").trim()][0] || "?").toUpperCase();
  const fallback = () => el("span", { class: "av fb", "aria-hidden": "true", text: letter });
  if (!c.image || !/^https?:\/\/|^\//.test(c.image)) return fallback();
  // Live coins load through our cached proxy (many image hosts refuse cross-site loads); sample data keeps its own paths.
  const src = c.mint && c.image.startsWith("https://") ? `/api/image/${c.mint}` : c.image;
  const img = el("img", { class: "av", src, alt: "", width: 24, height: 24, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
  img.addEventListener("error", () => img.replaceWith(fallback()), { once: true });
  return img;
}

/** Bonding-curve progress as a ring: the track is the whole curve, the arc how much of it has been bought. */
export function ring(pctDone, size = 14, stroke = 2) {
  const r = (size - stroke) / 2, len = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pctDone || 0));
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle class="trk" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${(len * p) / 100} ${len}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
}

/** 24h of hourly closes as a line. Nothing is drawn with fewer than 2 points. */
export function sparkline(points, w = 84, h = 24) {
  const v = (points || []).filter(Number.isFinite);
  if (v.length < 2) return "";
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || hi || 1;
  const xy = v.map((p, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(h - 2 - ((p - lo) / span) * (h - 4)).toFixed(1)}`).join(" ");
  const up = v[v.length - 1] >= v[0];
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${xy}" fill="none" stroke="var(${up ? "--up" : "--down"})" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

/** The token's venue in a few characters: curve progress, or PumpSwap. */
export function venue(c) {
  if (onCurve(c)) {
    const p = c.curvePct;
    return el("span", { class: "ven", title: p == null ? "On the pump.fun bonding curve" : `On the pump.fun bonding curve, ${p.toFixed(1)}% sold`, html: ring(p, 13) }, p == null ? "" : Math.floor(p) + "%");
  }
  return el("span", { class: "ven", title: "Trading on a PumpSwap pool", text: "PumpSwap" });
}

// ---------- copying: the icon turns into a check, no toast ----------
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
/** A button that copies text. It shows a check for a moment, or a cross with the reason when the browser refuses. */
export function copyBtn(text, label, cls = "icon-btn", size = 14, kids = [], ico = "copy") {
  const b = el("button", { class: cls, type: "button", "aria-label": label, title: label, html: icon(ico, size) }, ...kids);
  const svg = () => b.querySelector("svg");
  b.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const ok = await copyText(typeof text === "function" ? text() : text);
    svg().outerHTML = icon(ok ? "check" : "x", size, 2);
    b.classList.add(ok ? "ok" : "bad");
    b.title = ok ? "Copied" : "Your browser blocked copying. Select the text and copy it by hand.";
    clearTimeout(b.t);
    b.t = setTimeout(() => { svg().outerHTML = icon(ico, size); b.classList.remove("ok", "bad"); b.title = label; }, 1500);
  });
  return b;
}

// ---------- a menu button for one choice: arrows move, Enter picks, Esc closes ----------
export function dropdown({ label, value, options, onChange, signal }) {
  const cur = el("span");
  const btn = el("button", { class: "dd-btn", type: "button", "aria-haspopup": "menu", "aria-expanded": "false" }, el("span", { class: "k", text: label }), cur);
  btn.insertAdjacentHTML("beforeend", icon("down", 14));
  const items = options.map(([v, t]) => {
    const b = el("button", { type: "button", role: "menuitemradio", tabindex: "-1", "data-v": v }, el("span", { text: t }));
    b.insertAdjacentHTML("beforeend", icon("check", 14, 2));
    return b;
  });
  const menu = el("div", { class: "pop menu", role: "menu", "aria-label": label, hidden: true }, items);
  const wrap = el("div", { class: "dd" }, btn, menu);
  const set = (v) => {
    value = v;
    cur.textContent = options.find(([k]) => k === v)?.[1] ?? "";
    items.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === v)));
  };
  const open = () => { menu.hidden = false; btn.setAttribute("aria-expanded", "true"); (items.find((b) => b.dataset.v === value) || items[0]).focus(); };
  const close = (focus) => { if (menu.hidden) return; menu.hidden = true; btn.setAttribute("aria-expanded", "false"); if (focus) btn.focus(); };
  btn.addEventListener("click", () => (menu.hidden ? open() : close()));
  btn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open(); } });
  menu.addEventListener("click", (e) => {
    const b = e.target.closest("[role=menuitemradio]");
    if (!b) return;
    close(true);
    if (b.dataset.v !== value) { set(b.dataset.v); onChange(value); }
  });
  menu.addEventListener("keydown", (e) => {
    const i = items.indexOf(document.activeElement), n = items.length;
    const to = { ArrowDown: (i + 1) % n, ArrowUp: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (to != null) { e.preventDefault(); items[to].focus(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "Tab") close();
  });
  document.addEventListener("click", (e) => { if (!wrap.contains(e.target)) close(); }, { signal });
  set(value);
  return wrap;
}

// ---------- watchlist: a list of mints in this browser, newest first ----------
const WKEY = "opendex.watch";
export const WATCH_MAX = 50; // /api/coins?mints= takes 50
const readWatch = () => { try { const a = JSON.parse(localStorage.getItem(WKEY) || "[]"); return Array.isArray(a) ? a.filter(isMint) : []; } catch { return []; } };
const subs = new Set();
export const watch = {
  list: readWatch,
  has: (m) => readWatch().includes(m),
  /** Adds or removes a mint. Returns false when the list is full. */
  toggle(m) {
    const a = readWatch(), i = a.indexOf(m);
    if (i >= 0) a.splice(i, 1);
    else if (a.length >= WATCH_MAX) return false;
    else a.unshift(m);
    try { localStorage.setItem(WKEY, JSON.stringify(a)); } catch { return false; }
    subs.forEach((f) => f(a));
    return true;
  },
  on(fn, signal) { subs.add(fn); signal?.addEventListener("abort", () => subs.delete(fn)); },
};
addEventListener("storage", (e) => { if (e.key === WKEY) subs.forEach((f) => f(readWatch())); });

/** The watchlist star for one coin; stays in step with every other star for the same coin. */
export function starBtn(mint, signal, cls = "icon-btn star") {
  const b = el("button", { class: cls, type: "button", html: icon("star", 16) });
  const sync = () => {
    const on = watch.has(mint);
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", on ? "Remove from watchlist" : "Add to watchlist");
    b.title = on ? "Remove from watchlist" : "Add to watchlist";
  };
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!watch.toggle(mint)) { b.title = `Your watchlist holds ${WATCH_MAX} coins. Remove one first.`; b.classList.add("bad"); setTimeout(() => b.classList.remove("bad"), 1500); }
  });
  watch.on(sync, signal);
  sync();
  return b;
}

// ---------- profiles: the signed message, hashing, base58/base64 ----------
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function b58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = "1" + out; }
  return out;
}
export function b58decode(s) {
  let n = 0n;
  for (const ch of s) {
    const v = B58.indexOf(ch);
    if (v < 0) throw new Error("Invalid base58");
    n = n * 58n + BigInt(v);
  }
  const out = [];
  while (n > 0n) { out.unshift(Number(n % 256n)); n /= 256n; }
  for (const ch of s) { if (ch !== "1") break; out.unshift(0); }
  return new Uint8Array(out);
}
export function b64encode(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const b64decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function sha256Hex(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const FIELD_KEYS = ["description", "website", "x", "telegram", "discord"];
/** Same text the server rebuilds (docs/API.md, src/profile.js): keys in this order, every value trimmed. */
export const fieldsHash = (f) => sha256Hex(JSON.stringify(Object.fromEntries(FIELD_KEYS.map((k) => [k, (f[k] ?? "").trim()]))));
export const profileMessage = ({ mint, signer, issued, fieldsHash: fh, bannerHash }) =>
  `opendex profile v1\nmint: ${mint}\nsigner: ${signer}\nissued: ${issued}\nfields: ${fh}\nbanner: ${bannerHash || "none"}`;
/** Ed25519 check in the browser. null when the browser can't do Ed25519. */
export async function ed25519Verify(signerB58, sigBytes, message) {
  let key;
  try { key = await crypto.subtle.importKey("raw", b58decode(signerB58), { name: "Ed25519" }, false, ["verify"]); }
  catch { return null; }
  try { return await crypto.subtle.verify({ name: "Ed25519" }, key, sigBytes, new TextEncoder().encode(message)); }
  catch { return false; }
}
export const ROLE = { creator: "creator", updateAuthority: "update authority", mintAuthority: "mint authority", holder: "holder" };
/** "Signed by the creator", "Signed by a holder" */
export const signedBy = (role) => (role === "holder" ? "Signed by a holder" : `Signed by the ${ROLE[role] || "authority"}`);
const LINKS = [["website", "Website", () => icon("globe", 14)], ["x", "X", () => brand("x", 13)], ["telegram", "Telegram", () => brand("telegram", 14)], ["discord", "Discord", () => brand("discord", 14)]];

/** The profile part of the coin's info panel, also drawn live on /list as the preview. bannerSrc is a URL or null. */
export function profileBlock(fields, bannerSrc, signedBtn) {
  const links = LINKS.filter(([k]) => fields[k]).map(([k, label, ico]) =>
    el("a", { href: fields[k], target: "_blank", rel: "noopener noreferrer nofollow", html: ico() + label }));
  return el("div", { class: "prof" },
    bannerSrc ? el("img", { class: "i-banner", src: bannerSrc, alt: "", width: 600, height: 200 }) : null,
    el("div", { class: "i-sec" },
      fields.description ? el("p", { class: "i-desc", text: fields.description }) : null,
      links.length ? el("div", { class: "socials" }, links) : null,
      signedBtn || null));
}
