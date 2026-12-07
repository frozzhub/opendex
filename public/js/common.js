// Shared by every page: where data comes from (the live API, or sample data when it isn't there), number formats,
// the header (search and the ··· menu), toasts, coin avatars, and the profile signing helpers.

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
export let sample = null; // the mock module, set only when the live API isn't answering or ?mock=1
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
/** Unix seconds on the server's clock (from the Date header), so a signature isn't refused for a wrong local clock. */
export const serverNow = () => Math.floor((Date.now() + skewMs) / 1000);

export async function api(path, init) {
  await boot();
  if (sample) return sample.api(path, init);
  let r;
  try { r = await fetch(path, init); } catch { throw new ApiError(0, "Can't reach opendex. Check your connection and try again."); }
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
    forced ? "These are real coin names with simulated prices, because the address has ?mock=1. " : "The live indexer isn't answering, so these are real coin names with simulated prices. ",
    forced ? el("a", { href: live.pathname + live.search, text: "Use live data" }) : null);
  document.body.prepend(bar);
}

/** Run fn now and every ms after it finishes; pauses while the tab is hidden. */
export function every(ms, fn) {
  let t, busy = false;
  const run = async () => {
    clearTimeout(t);
    if (busy) return;
    if (!document.hidden) { busy = true; try { await fn(); } finally { busy = false; } }
    t = setTimeout(run, ms);
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) run(); });
  run();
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
export const priceSol = (n) => (n == null ? "" : price(n, "") + " SOL");

function compact(n) {
  const a = Math.abs(n);
  // thresholds sit just under each unit so 999,960 reads 1M, not 1000K; the + drops trailing zeros (1.00B → 1B)
  for (const [d, u] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (a >= d * 0.9995) return +(n / d).toFixed(a >= d * 9.995 ? 1 : 2) + u;
  return null;
}
/** $12.3K, $1.24M; small amounts keep cents. */
export function usd(n) {
  if (n == null || !Number.isFinite(n)) return "";
  const c = compact(n);
  if (c) return "$" + c;
  return "$" + (Math.abs(n) >= 10 ? Math.round(n) : n.toFixed(2));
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
  const body = a >= 10000 ? compact(a) : a >= 100 ? Math.round(a).toLocaleString("en-US") : a.toFixed(1);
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
export const short = (a, n = 4) => (a && a.length > n * 2 + 1 ? a.slice(0, n) + "…" + a.slice(-n) : a || "");
export const isMint = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
export const WINS = ["m5", "h1", "h6", "h24"];
export const WIN_LABEL = { m5: "5m", h1: "1h", h6: "6h", h24: "24h" };
/** A coin's display symbol: metadata can be missing for a few seconds after a coin is created. */
export const symbolOf = (c) => (c.symbol || "").trim() || short(c.mint);

// ---------- icons (lucide, ISC licence) ----------
const P = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  ext: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  badge: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
  scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
  github: '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  circle: '<circle cx="12" cy="12" r="9"/>',
};
export const icon = (name, size = 16, stroke = 1.75) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;

// ---------- avatars ----------
function hue(s) {
  let h = 0;
  for (const ch of s || "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}
/** The coin's image, or its first letter on a tinted circle when it has none or the image fails. */
export function avatar(c) {
  const letter = ([...(c.symbol || c.name || "").trim()][0] || "?").toUpperCase();
  const fallback = () => el("span", { class: "av fb", style: `--h:${hue(c.mint)}`, "aria-hidden": "true", text: letter });
  if (!c.image || !/^https?:\/\/|^\//.test(c.image)) return fallback();
  // Live coins load through our cached proxy (many image hosts refuse cross-site loads); sample data keeps its own paths.
  const src = c.mint && c.image.startsWith("https://") ? `/api/image/${c.mint}` : c.image;
  const img = el("img", { class: "av", src, alt: "", width: 24, height: 24, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
  img.addEventListener("error", () => img.replaceWith(fallback()), { once: true });
  return img;
}

// ---------- toasts and copy ----------
export function toast(text, bad = false) {
  const box = $(".toasts") || document.body.appendChild(el("div", { class: "toasts", role: "status", "aria-live": "polite" }));
  const t = el("div", { class: "toast" + (bad ? " bad" : ""), html: icon(bad ? "alert" : "check", 16, 2) }, el("span", { text }));
  box.append(t);
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 220); }, bad ? 4200 : 2200);
}
export async function copy(text, done = "Copied") {
  try { await navigator.clipboard.writeText(text); toast(done); }
  catch { toast("Couldn't copy. Select the text and copy it by hand.", true); }
}

// ---------- header: ··· menu and search ----------
export function initHeader() {
  const moreBtn = $("#moreBtn"), menu = $("#moreMenu");
  const setMenu = (open) => { menu.hidden = !open; moreBtn.setAttribute("aria-expanded", String(open)); };
  moreBtn.addEventListener("click", () => setMenu(menu.hidden));
  menu.addEventListener("click", (e) => { if (e.target.closest("a")) setMenu(false); });
  document.addEventListener("click", (e) => { if (!menu.hidden && !e.target.closest(".menu-w")) setMenu(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { setMenu(false); moreBtn.focus(); } });
  initSearch();
}

function initSearch() {
  const top = $(".top"), input = $("#q"), box = $("#results");
  let timer, seq = 0, sel = -1;
  const links = () => $$("a", box);
  const hide = () => { box.hidden = true; box.replaceChildren(); sel = -1; input.setAttribute("aria-expanded", "false"); };
  const show = (...kids) => { box.replaceChildren(...kids); box.hidden = false; input.setAttribute("aria-expanded", "true"); };
  const mark = (i) => { links().forEach((a, j) => a.setAttribute("aria-selected", String(j === i))); sel = i; };

  async function run() {
    const q = input.value.trim(), my = ++seq;
    if (!q) return hide();
    try {
      const { coins } = await api("/api/search?q=" + encodeURIComponent(q));
      if (my !== seq) return;
      const rows = coins.map((c) => el("a", { href: "/t/" + c.mint, role: "option", "aria-selected": "false" },
        avatar(c),
        el("span", { class: "t" }, el("b", { class: "sym", text: symbolOf(c) }), el("span", { class: "nm", text: c.name || "" })),
        el("span", { class: "r-num num" }, price(c.priceUsd), el("small", { text: c.mcapUsd ? usd(c.mcapUsd) + " mcap" : "" }))));
      if (!rows.length && isMint(q)) rows.push(el("a", { href: "/t/" + q, role: "option" }, el("span", { class: "av fb", style: "--h:40", text: "?" }), el("span", { class: "t" }, el("b", { class: "sym", text: "Open " + short(q) })), el("span")));
      show(...(rows.length ? rows : [el("p", { text: `No coin matches “${q}”. Try a mint address, a symbol or a name.` })]));
      if (rows.length) mark(0);
    } catch (e) {
      if (my === seq) show(el("p", { text: e.message }));
    }
  }
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 160); });
  input.addEventListener("focus", () => { if (input.value.trim() && box.hidden) run(); });
  input.addEventListener("keydown", (e) => {
    const n = links().length;
    if (e.key === "ArrowDown" && n) { e.preventDefault(); mark((sel + 1) % n); links()[sel].scrollIntoView({ block: "nearest" }); }
    else if (e.key === "ArrowUp" && n) { e.preventDefault(); mark((sel - 1 + n) % n); links()[sel].scrollIntoView({ block: "nearest" }); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const q = input.value.trim();
      if (sel >= 0 && links()[sel]) location.href = links()[sel].href;
      else if (isMint(q)) location.href = "/t/" + q;
      else run();
    } else if (e.key === "Escape") { hide(); input.blur(); top.classList.remove("searching"); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".search") && !e.target.closest(".search-btn")) hide(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.activeElement?.isContentEditable) {
      e.preventDefault();
      if (getComputedStyle($(".search")).display === "none") top.classList.add("searching");
      input.focus();
    }
  });
  $(".search-btn").addEventListener("click", () => { top.classList.add("searching"); input.focus(); });
  $(".s-close").addEventListener("click", () => { top.classList.remove("searching"); input.value = ""; hide(); });
}

// ---------- profiles: the signed message, hashing, base58/base64, and the profile block ----------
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
export const ROLE = { creator: "creator", updateAuthority: "update authority", mintAuthority: "mint authority" };
const LINKS = [["website", "Website"], ["x", "X"], ["telegram", "Telegram"], ["discord", "Discord"]];

/** The coin page's profile block, also drawn live on /list as the preview. bannerSrc is a URL or null. */
export function profileBlock(fields, bannerSrc, signedBtn) {
  const links = LINKS.filter(([k]) => fields[k]).map(([k, label]) =>
    el("a", { href: fields[k], target: "_blank", rel: "noopener noreferrer nofollow", html: label + icon("ext", 13) }));
  return el("section", { class: "prof" },
    bannerSrc ? el("img", { class: "banner", src: bannerSrc, alt: "", width: 600, height: 200 }) : null,
    fields.description ? el("p", { class: "desc", text: fields.description }) : null,
    links.length ? el("div", { class: "links" }, links) : null,
    signedBtn || null);
}
