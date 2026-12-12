// The app shell on every page: the sidebar (a drawer on small screens), the top bar and its search.
import { $, $$, el, api, boot, icon, avatar, price, usd, pct, symbolOf, nameOf, isMint, short, count, age, watch, every } from "./common.js";

// One link per place. The screener's own tabs (New, Graduating…) live on the screener, so here they all light "Screener".
// "List your coin" is the top bar's button, so it isn't repeated here.
const NAV = [
  ["screener", "/", "candles", "Screener"],
  ["pulse", "/pulse", "cols", "Pulse"],
  ["multichart", "/multichart", "grid", "Multichart"],
];
const SCREENER = new Set(["trending", "new", "graduating", "graduated", "gainers"]);
const MORE = [
  ["rules", "/rules", "scale", "Rules"],
  ["api", "https://github.com/frozzhub/opendex/blob/main/docs/API.md", "code", "API"],
  ["github", "https://github.com/frozzhub/opendex", "github", "GitHub"],
];
const WATCH_SHOWN = 8;
const wide = matchMedia("(min-width: 1024px)");
let go = (url) => { location.href = url; };
/** app.js routes inside the single page; other pages load the address. */
export const setNavigator = (fn) => { go = fn; };
export const navigate = (url) => go(url);

export function initShell(active) {
  const side = $("#side"), top = $("#top");
  side.replaceChildren(
    el("div", { class: "side-head" },
      el("a", { class: "mark", href: "/", "aria-label": "opendex home", html: "<b>o</b><span class=\"rest\">pendex</span>" }),
      el("button", { class: "icon-btn", type: "button", id: "drawerClose", "aria-label": "Close menu", html: icon("x", 18), hidden: true })),
    el("nav", { class: "side-nav", "aria-label": "Main" },
      NAV.map(([key, href, ico, label]) => el("a", { href, "data-nav": key, title: label, html: icon(ico, 18) }, el("span", { text: label }))),
      el("a", { class: "w-head", href: "/watchlist", "data-nav": "watchlist", title: "Watchlist", html: icon("star", 18) },
        el("span", { text: "Watchlist" }), el("span", { class: "n", id: "watchN" })),
      el("div", { class: "w-list", id: "watchList" })),
    el("div", { class: "side-foot" },
      el("nav", { class: "side-more", "aria-label": "About opendex" }, MORE.map(([key, href, ico, label]) => {
        const ext = href.startsWith("http");
        return el("a", { href, "data-nav": key, title: label, target: ext ? "_blank" : null, rel: ext ? "noopener" : null, html: icon(ico, 15) }, el("span", { text: label }));
      })),
      el("div", { class: "side-status" },
        el("p", { class: "health", id: "health", "aria-live": "off" }),
        el("button", { class: "icon-btn side-toggle", type: "button", id: "sideToggle" }))));

  top.replaceChildren(
    el("button", { class: "icon-btn menu-btn", type: "button", id: "menuBtn", "aria-label": "Open menu", "aria-controls": "side", "aria-expanded": "false", html: icon("menu", 20) }),
    el("a", { class: "mark", href: "/", "aria-label": "opendex home", html: "<b>o</b>pendex" }),
    el("div", { class: "search", role: "search" },
      el("span", { class: "s-ico", html: icon("search", 16) }),
      el("input", { id: "q", type: "search", placeholder: "Search mint, symbol or name", autocomplete: "off", spellcheck: "false", enterkeyhint: "search",
        role: "combobox", "aria-label": "Search coins by mint, symbol or name", "aria-autocomplete": "list", "aria-controls": "results", "aria-expanded": "false" }),
      el("kbd", { "aria-hidden": "true", text: "/" }),
      el("button", { class: "s-close", type: "button", "aria-label": "Close search", html: icon("x", 18) }),
      el("div", { class: "pop results", id: "results", role: "listbox", "aria-label": "Search results", hidden: true })),
    el("div", { class: "top-acts" },
      el("button", { class: "icon-btn search-btn", type: "button", "aria-label": "Search", html: icon("search", 20) }),
      el("a", { class: "btn", href: "/list", html: `<span>List<span class="long"> your coin</span></span>` })));

  setActive(active);
  initSide(side);
  initSearch(top);
  watchCount();
  health();
}

export function setActive(key) {
  if (SCREENER.has(key)) key = "screener";
  for (const a of $$(".side a[data-nav]")) {
    if (a.dataset.nav === key) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  markCoin();
  closeDrawer();
}
const markCoin = () => { for (const a of $$(".w-list a")) { if (a.pathname === location.pathname) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); } };

// ---------- sidebar: collapse on wide screens, a drawer on small ones ----------
let closeDrawer = () => {};
function initSide(side) {
  const root = document.documentElement, toggle = $("#sideToggle"), menuBtn = $("#menuBtn"), closeBtn = $("#drawerClose");
  const syncToggle = () => {
    const mini = root.dataset.side === "mini";
    toggle.innerHTML = icon(mini ? "expand" : "collapse", 18);
    toggle.setAttribute("aria-label", mini ? "Expand sidebar" : "Collapse sidebar");
    toggle.title = mini ? "Expand sidebar" : "Collapse sidebar";
  };
  toggle.addEventListener("click", () => {
    const mini = root.dataset.side !== "mini";
    if (mini) root.dataset.side = "mini"; else delete root.dataset.side;
    try { localStorage.setItem("opendex.side", mini ? "mini" : ""); } catch { /* private mode */ }
    syncToggle();
    dispatchEvent(new Event("resize"));
  });
  syncToggle();

  let scrim = null;
  const others = () => [$(".main")].filter(Boolean);
  const open = () => {
    side.classList.add("open");
    closeBtn.hidden = false;
    menuBtn.setAttribute("aria-expanded", "true");
    scrim = el("div", { class: "scrim", onclick: () => closeDrawer() });
    document.body.append(scrim);
    others().forEach((n) => (n.inert = true));
    $(".side-nav a", side)?.focus();
  };
  closeDrawer = (restore) => {
    if (!side.classList.contains("open")) return;
    side.classList.remove("open");
    closeBtn.hidden = true;
    menuBtn.setAttribute("aria-expanded", "false");
    scrim?.remove();
    others().forEach((n) => (n.inert = false));
    if (restore) menuBtn.focus();
  };
  menuBtn.addEventListener("click", open);
  closeBtn.addEventListener("click", () => closeDrawer(true));
  side.addEventListener("click", (e) => { if (e.target.closest(".side-nav a")) closeDrawer(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && side.classList.contains("open")) closeDrawer(true); });
  wide.addEventListener("change", () => closeDrawer());
}

// The starred coins under Watchlist, live: avatar, symbol and 1h change, the first few in the order starred.
function watchCount() {
  const n = $("#watchN"), box = $("#watchList");
  let coins = new Map();
  const draw = () => {
    const mints = watch.list();
    n.textContent = mints.length ? String(mints.length) : "";
    box.replaceChildren(...mints.slice(0, WATCH_SHOWN).map((m) => {
      const c = coins.get(m) || { mint: m };
      const [ch, cls] = pct(c.change?.h1);
      return el("a", { href: "/t/" + m, title: (c.symbol ? symbolOf(c) : short(m)) + (ch ? " · " + ch + " in 1h" : "") },
        avatar(c), el("span", { class: "w-sym", text: c.symbol ? symbolOf(c) : short(m, 3) }), el("span", { class: "w-ch " + (cls || ""), text: ch || "" }));
    }), ...(mints.length > WATCH_SHOWN ? [el("a", { class: "w-more", href: "/watchlist", text: "All " + mints.length })] : []));
    markCoin();
  };
  const load = async () => {
    const mints = watch.list().slice(0, WATCH_SHOWN);
    if (mints.length) coins = new Map((await api("/api/coins?mints=" + mints.join(","))).coins.map((c) => [c.mint, c]));
    draw();
  };
  draw();
  boot().then(() => {
    const refresh = every(15000, load);
    watch.on(() => { draw(); refresh(); });
  });
}

async function health() {
  const box = $("#health");
  await boot();
  every(30000, async () => {
    try {
      const h = await api("/api/health");
      box.replaceChildren(...(h.connected
        ? [el("b", { text: count(h.tradesPerMin) }), " trades/min", el("br"), count(h.coinsTracked) + " coins · " + (h.lagSec == null ? "" : age(h.lagSec) + " behind")]
        : ["Indexer reconnecting"]));
      box.title = h.connected ? "From /api/health: trades the indexer read in the last minute, coins it tracks, and how far behind the chain it is." : "";
    } catch { box.textContent = ""; }
  });
}

// ---------- search: "/" focuses it, arrows move, Enter opens ----------
function initSearch(top) {
  const input = $("#q", top), box = $("#results", top), wrap = $(".search", top);
  let timer, seq = 0, sel = -1;
  const rows = () => $$(".r", box);
  const hide = () => { box.hidden = true; box.replaceChildren(); sel = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  const show = (...kids) => { box.replaceChildren(...kids); box.hidden = false; input.setAttribute("aria-expanded", "true"); };
  const mark = (i) => {
    rows().forEach((a, j) => a.setAttribute("aria-selected", String(j === i)));
    sel = i;
    const a = rows()[i];
    if (a) { input.setAttribute("aria-activedescendant", a.id); a.scrollIntoView({ block: "nearest" }); }
  };
  const close = () => { hide(); top.classList.remove("searching"); };

  async function run() {
    const q = input.value.trim(), my = ++seq;
    if (!q) return hide();
    try {
      const { coins } = await api("/api/search?q=" + encodeURIComponent(q));
      if (my !== seq) return;
      const list = coins.map((c, i) => {
        const [ch, cls] = pct(c.change?.h24);
        return el("a", { class: "r", id: "sr" + i, href: "/t/" + c.mint, role: "option", "aria-selected": "false" },
          avatar(c),
          el("span", { class: "t" }, el("b", { text: symbolOf(c) }), el("small", { text: nameOf(c) || short(c.mint) })),
          el("span", { class: "v" }, price(c.priceUsd), el("small", { class: cls, text: ch || "–" })),
          el("span", { class: "v c-liq" }, usd(c.liqUsd) || "–", el("small", { text: "Liq" })),
          el("span", { class: "v c-mcap" }, usd(c.mcapUsd) || "–", el("small", { text: "Mcap" })));
      });
      if (!list.length && isMint(q)) list.push(el("a", { class: "r", id: "sr0", href: "/t/" + q, role: "option", "aria-selected": "false" },
        el("span", { class: "av fb", text: "?" }), el("span", { class: "t" }, el("b", { text: "Open " + short(q) }), el("small", { text: "Not seen trading yet" }))));
      show(...(list.length ? list : [el("p", { text: `No coin matches “${q}”. Try a mint address, a symbol or a name.` })]));
      if (list.length) mark(0);
    } catch (e) {
      if (my === seq) show(el("p", { text: e.status === 429 ? "Too many searches. Wait a moment." : e.message }));
    }
  }
  const open = (href) => { close(); input.value = ""; input.blur(); navigate(href); };
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 150); });
  input.addEventListener("focus", () => { if (input.value.trim() && box.hidden) run(); });
  input.addEventListener("keydown", (e) => {
    const n = rows().length;
    if (e.key === "ArrowDown" && n) { e.preventDefault(); mark((sel + 1) % n); }
    else if (e.key === "ArrowUp" && n) { e.preventDefault(); mark((sel - 1 + n) % n); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const q = input.value.trim();
      if (sel >= 0 && rows()[sel]) open(new URL(rows()[sel].href).pathname);
      else if (isMint(q)) open("/t/" + q);
      else run();
    } else if (e.key === "Escape") { close(); input.blur(); }
  });
  box.addEventListener("click", (e) => {
    const a = e.target.closest("a.r");
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    open(new URL(a.href).pathname);
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".search") && !e.target.closest(".search-btn")) hide(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    const a = document.activeElement;
    if (/INPUT|TEXTAREA|SELECT/.test(a?.tagName) || a?.isContentEditable) return;
    e.preventDefault();
    if (getComputedStyle(wrap).display === "none") top.classList.add("searching");
    input.focus();
  });
  $(".search-btn", top).addEventListener("click", () => { top.classList.add("searching"); input.focus(); });
  $(".s-close", top).addEventListener("click", () => { input.value = ""; close(); });
}
