// The screener: trending strip, tabs, rank, window and filters (all in the URL), and one dense table that refreshes every
// 5 seconds in place. The pointer over the table pauses it, the way GMGN does, so a row never moves under a click.
import { api, $, $$, el, avatar, price, usd, count, pct, age, when, every, icon, serverNow, symbolOf, nameOf, venue, sparkline, starBtn, watch,
  WINS, WIN_LABEL, dropdown } from "./common.js";
import { GROUPS, RANGES, FLAGS, CHOICES, WORDS, parseFilters, filterQuery, countFilters } from "./filterspec.js";

const TABS = [["trending", "/", "flame", "Trending"], ["new", "/new", "sprout", "New"], ["graduating", "/graduating", "gauge", "Graduating"],
  ["graduated", "/graduated", "cap", "Graduated"], ["gainers", "/gainers", "trend", "Gainers"], ["watchlist", "/watchlist", "star", "Watchlist"]];
const TITLE = { trending: "Trending", new: "New coins", graduating: "Graduating", graduated: "Graduated", gainers: "Gainers", watchlist: "Watchlist" };
const INTRO = {
  trending: ["Every pump.fun and PumpSwap coin is listed free from its first trade. Trending is a public formula over the last hour, with no paid spots. ", ["How it works", "/rules#trending"]],
  volume: ["Most volume traded in the window you pick, across every coin opendex tracks."],
  new: ["Newest coins first, from the moment they trade."],
  graduating: ["Coins on their pump.fun bonding curve that traded in the last hour, closest to graduating first."],
  graduated: ["Coins that filled their bonding curve and moved to a PumpSwap pool, newest graduation first."],
  gainers: ["Biggest price rise in the window you pick, among coins that clear the trending bar. ", ["The bar", "/rules#trending"]],
  watchlist: ["Coins you starred. The list lives in this browser and is never sent anywhere."],
};
const COLS = [["rank", "#"], ["tok", "Token"], ["price", "Price"], ["age", "Age"], ["txns", "Txns"], ["vol", "Volume"], ["makers", "Makers"],
  ["m5", "5M"], ["h1", "1H"], ["h6", "6H"], ["h24", "24H"], ["liq", "Liquidity"], ["mcap", "Mcap"], ["spark", "Last 24H"],
  ["av", ""], ["meta", ""]]; // the last two only show on phones, where a row becomes two lines
// why a row is marked as a likely fake (same rules as /rules#fakes)
const SUS = { seeded: "Pool seeded with most of the supply", dust: "Heavy volume on tiny liquidity", wash: "Most trades come from a few wallets", copy: "A coin with more liquidity has this ticker",
  holders: "Top 10 holders own over 40% of the supply", churn: "Most volume is wallets buying and selling the same amount" };
const TIPS = { txns: "Buys and sells in the window", vol: "USD traded in the window", makers: "Wallets that traded in the window. Counted only for windows the indexer has watched in full; otherwise –.",
  liq: "SOL in the curve or pool, both sides, in USD", age: "Time since the coin was created", spark: "Hourly price over the last 24 hours" };
const PAGE = 50;
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let stripCache = null; // the strip draws at once when the screener mounts again

export function mount(root, { tab, signal }) {
  const q = new URLSearchParams(location.search);
  const isWatch = tab === "watchlist";
  let win = WINS.includes(q.get("w")) ? q.get("w") : "h1";
  let rank = tab === "trending" && q.get("rank") === "volume" ? "volume" : "trending";
  let sort = COLS.some(([k]) => k === q.get("sort") && VAL[k]) ? q.get("sort") : null;
  let dir = q.get("dir") === "asc" ? "asc" : "desc";
  // Each list keeps its own filters (Graduating and Gainers want different ones). A link with filters wins over the saved ones.
  const SAVE = "opendex.filters." + tab;
  const f = parseFilters(q);
  if (!countFilters(f).all && !isWatch) { try { Object.assign(f, parseFilters(new URLSearchParams(localStorage.getItem(SAVE) || ""))); } catch {} }
  let pages = 1, total = 0, hiddenN = 0, first = true, gen = 0, paused = false, pending = false, last = [];
  const rows = new Map(), ranks = new Map();

  document.title = `${TITLE[tab]} · opendex`;

  // ---------- page ----------
  const strip = el("div", { class: "strip", "aria-label": "Trending coins" },
    el("span", { class: "strip-l", html: icon("flame", 14) + "Trending" }), el("ol"));
  const intro = el("p");
  const tabsEl = el("nav", { class: "tabs", "aria-label": "Lists" });
  const winSeg = el("div", { class: "seg", role: "group", "aria-label": "Time window" },
    WINS.map((w) => el("button", { type: "button", "data-w": w, "aria-pressed": String(w === win), text: WIN_LABEL[w], onclick: () => setWin(w) })));
  const rankDd = tab === "trending" ? dropdown({ label: "Rank by", value: rank, options: [["trending", "Trending"], ["volume", "Volume"]], onChange: (v) => { rank = v; sort = null; reset(); }, signal }) : null;
  const pausedEl = el("span", { class: "paused", role: "status", html: icon("pause", 13) }, "Paused");
  const fBtn = el("button", { class: "f-btn", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false" });
  const fClear = el("button", { class: "icon-btn f-clear", type: "button", "aria-label": "Clear filters", title: "Clear filters", html: icon("x", 14), hidden: true, onclick: () => { clearFilters(); reset(); } });
  const fPanel = filterPanel();
  const fWrap = isWatch ? null : el("div", { class: "f-wrap" }, fBtn, fPanel);
  const table = el("table", { class: "tbl", "data-w": win });
  const thead = el("thead", {}, el("tr", {}, COLS.map(([k, label]) => th(k, label))));
  const tbody = el("tbody");
  table.append(el("caption", { class: "sr", text: TITLE[tab] }), thead, tbody);
  const line = el("p", { class: "one-line", hidden: true });
  const more = el("button", { class: "btn ghost", type: "button", text: `Show ${PAGE} more`, onclick: () => { pages++; more.disabled = true; load(true).finally(() => (more.disabled = false)); } });
  const moreRow = el("div", { class: "more-row", hidden: true }, more);
  const fakeNote = el("p", { class: "fake-note", hidden: true });

  root.append(strip, el("section", { class: "scr" },
    el("h1", { class: "sr", text: TITLE[tab] }),
    el("div", { class: "scr-intro" }, intro, fakeNote),
    el("div", { class: "bar" }, tabsEl, el("div", { class: "bar-r" }, pausedEl, rankDd, winSeg, fWrap, fClear)),
    el("div", { class: "tbl-wrap" }, table), line, moreRow));

  function th(k, label) {
    if (!VAL[k]) return el("th", { class: "c-" + k, scope: "col", title: TIPS[k] || null, text: label });
    const b = el("button", { type: "button", title: TIPS[k] ? TIPS[k] + ". Click to sort." : "Click to sort" }, label);
    b.addEventListener("click", () => {
      if (sort !== k) { sort = k; dir = k === "age" ? "asc" : "desc"; }
      else if (dir === (k === "age" ? "asc" : "desc")) dir = dir === "asc" ? "desc" : "asc";
      else sort = null;
      sync();
      render(last, false);
    });
    return el("th", { class: "c-" + k, scope: "col" }, b);
  }

  // ---------- state ↔ URL ----------
  function shared() {
    const u = new URLSearchParams();
    if (win !== "h1") u.set("w", win);
    return filterQuery(f, u);
  }
  function sync() {
    const u = shared();
    if (rank === "volume") u.set("rank", "volume");
    if (sort) { u.set("sort", sort); u.set("dir", dir); }
    const s = u.toString();
    history.replaceState(null, "", location.pathname + (s ? "?" + s : ""));
    if (!isWatch) try { localStorage.setItem(SAVE, filterQuery(f).toString()); } catch {}
    const tq = win !== "h1" ? "?w=" + win : ""; // the window carries across lists; filters stay with their own list
    tabsEl.replaceChildren(...TABS.map(([k, href, ico, label]) => el("a", { href: href + (k !== "watchlist" ? tq : ""), "aria-current": k === tab ? "page" : null, html: icon(ico, 15) },
      label, k === "watchlist" && watch.list().length ? el("span", { class: "n", text: String(watch.list().length) }) : null)));
    $$("button", winSeg).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.w === win)));
    table.dataset.w = win;
    for (const t of $$("th", thead)) {
      const k = t.className.slice(2);
      if (sort === k) t.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending"); else t.removeAttribute("aria-sort");
      const b = $("button", t);
      if (b) { $("svg", b)?.remove(); if (sort === k) b.insertAdjacentHTML("beforeend", icon(dir === "asc" ? "arrowUp" : "arrowDown", 11, 2)); }
    }
    const n = activeFilters();
    fBtn.innerHTML = icon("sliders", 14) + (n ? `${n} filter${n > 1 ? "s" : ""}` : "Filters");
    fBtn.classList.toggle("on", n > 0);
    fClear.hidden = !n;
    const [text, link] = INTRO[tab === "trending" && rank === "volume" ? "volume" : tab];
    intro.replaceChildren(text, link ? el("a", { class: "lnk", href: link[1], text: link[0] }) : "");
  }

  function setWin(w) {
    if (w === win) return;
    win = w;
    // the order itself depends on the window for these; elsewhere only the columns change
    if (tab === "gainers" || rank === "volume" || activeFilters()) return reset();
    sync();
    render(last, false);
    load();
  }

  // ---------- filters ----------
  function activeFilters() { return countFilters(f).all; }
  function clearFilters() { for (const k of Object.keys(f)) delete f[k]; }
  function filterPanel() {
    let group = GROUPS[0][0];
    const winTags = [];
    const field = (name, ph, unit, signed) => el("label", { class: unit ? "affix" + (unit !== "$" ? " suf" : "") : "plain" }, el("span", { class: "sr", text: ph }),
      el("input", { class: "input", name, inputmode: signed ? "text" : "decimal", autocomplete: "off", placeholder: ph }), unit ? el("i", { text: unit === "min ago" ? "min" : unit }) : null);
    const label = (text, tip, w) => {
      const t = w ? el("i", { class: "f-win" }) : null;
      if (t) winTags.push(t);
      return el("span", { class: "f-l", title: tip || null }, text, t);
    };
    const segs = {};
    const tabBtns = {}, bodies = {};
    const tabs = el("div", { class: "seg f-tabs", role: "tablist", "aria-label": "Filter groups" }, GROUPS.map(([g, name]) => (tabBtns[g] = el("button", {
      type: "button", role: "tab", id: "ft-" + g, "aria-controls": "fg-" + g, "aria-selected": String(g === group), onclick: () => show(g) }, name, el("span", { class: "n" })))));
    for (const [g] of GROUPS) {
      const rows = [];
      for (const c of CHOICES.filter((x) => x.g === g)) {
        segs[c.k] = el("div", { class: "seg", role: "group", "aria-label": c.label }, c.options.map(([v, t]) => el("button", { type: "button", "data-v": v, "aria-pressed": "false", text: t,
          onclick: (e) => { $$("button", segs[c.k]).forEach((x) => x.setAttribute("aria-pressed", String(x === e.currentTarget))); counts(); } })));
        rows.push(el("div", { class: "f-row one" }, label(c.label), segs[c.k]));
      }
      for (const r of RANGES.filter((x) => x.g === g))
        rows.push(el("div", { class: "f-row" }, label(r.label, r.tip, r.w), field("min" + r.k, "Min", r.unit, r.signed), el("span", { class: "to", text: "–" }), field("max" + r.k, "Max", r.unit, r.signed)));
      const flags = FLAGS.filter((x) => x.g === g);
      if (flags.length) rows.push(el("div", { class: "f-flags" }, flags.map((x) => el("label", { class: "chk", title: x.tip || null }, el("input", { type: "checkbox", name: x.k }), x.label))));
      bodies[g] = el("div", { class: "f-body", role: "tabpanel", id: "fg-" + g, "aria-labelledby": "ft-" + g, hidden: g !== group }, rows);
    }
    const err = el("p", { class: "hint bad", role: "alert" });
    const panel = el("form", { class: "pop filters", role: "dialog", "aria-label": "Filters", hidden: true, novalidate: true },
      el("div", { class: "f-head" }, el("h2", { text: "Filters" }), el("span", { class: "f-for", text: TITLE[tab] })),
      el("div", { class: "f-words" }, WORDS.map((w) => el("label", {}, el("span", { class: "f-l", text: w.label }),
        el("input", { class: "input", name: w.k, autocomplete: "off", spellcheck: "false", placeholder: w.k === "q" ? "cat, dog" : "rug, test" })))),
      tabs, Object.values(bodies), err,
      el("div", { class: "f-foot" },
        el("label", { class: "chk", title: "Coins the fake-coin rules hide. See Rules." }, el("input", { type: "checkbox", name: "suspect" }), "Show likely fakes"),
        el("div", { class: "f-btns" },
          el("button", { class: "btn ghost sm", type: "button", text: "Reset", onclick: () => { clearFilters(); fill(); } }),
          el("button", { class: "btn sm", type: "submit", text: "Apply" }))));
    function show(g) {
      group = g;
      for (const [k] of GROUPS) { tabBtns[k].setAttribute("aria-selected", String(k === g)); bodies[k].hidden = k !== g; }
    }
    /** The form as URL params, through the same parser the API uses. bad = first unreadable input. */
    function read() {
      const u = new URLSearchParams();
      let bad = null;
      for (const w of WORDS) u.set(w.k, $(`[name=${w.k}]`, panel).value);
      for (const r of RANGES) for (const side of ["min", "max"]) {
        const n = $(`[name=${side}${r.k}]`, panel), v = parseIn(r, n.value);
        n.setAttribute("aria-invalid", String(Number.isNaN(v)));
        if (Number.isNaN(v)) bad ||= n; else if (v != null) u.set(side + r.k, String(v));
      }
      for (const c of CHOICES) { const v = $("[aria-pressed=true]", segs[c.k])?.dataset.v; if (v) u.set(c.k, v); }
      for (const x of FLAGS) if ($(`[name=${x.k}]`, panel).checked) u.set(x.k, "1");
      return { next: parseFilters(u), bad };
    }
    function counts() {
      const n = countFilters(read().next);
      for (const [g] of GROUPS) $(".n", tabBtns[g]).textContent = n[g] ? String(n[g]) : "";
    }
    function fill() {
      for (const w of WORDS) $(`[name=${w.k}]`, panel).value = (f[w.k] || []).join(", ");
      for (const r of RANGES) for (const side of ["min", "max"]) { const n = $(`[name=${side}${r.k}]`, panel); n.value = f[side + r.k] == null ? "" : fmtIn(r, f[side + r.k]); n.removeAttribute("aria-invalid"); }
      for (const c of CHOICES) $$("button", segs[c.k]).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === (f[c.k] || ""))));
      for (const x of FLAGS) $(`[name=${x.k}]`, panel).checked = !!f[x.k];
      for (const t of winTags) t.textContent = WIN_LABEL[win];
      err.textContent = "";
      counts();
    }
    panel.addEventListener("input", counts);
    panel.addEventListener("submit", (e) => {
      e.preventDefault();
      const { next, bad } = read();
      if (bad) {
        err.textContent = "Use plain numbers. 10k, 2.5m and 1b work, and 30m, 2h and 1d for times.";
        show(GROUPS.find(([g]) => bodies[g].contains(bad))?.[0] || group);
        bad.focus();
        return;
      }
      clearFilters();
      Object.assign(f, next);
      close(true);
      reset();
    });
    const open = () => { fill(); panel.hidden = false; fBtn.setAttribute("aria-expanded", "true"); $("input", panel).focus(); };
    const close = (focus) => { if (panel.hidden) return; panel.hidden = true; fBtn.setAttribute("aria-expanded", "false"); if (focus) fBtn.focus(); };
    fBtn.addEventListener("click", () => (panel.hidden ? open() : close()));
    document.addEventListener("click", (e) => { if (!panel.hidden && !e.target.closest(".f-wrap")) close(); }, { signal });
    panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(true); } });
    return panel;
  }

  // ---------- rows ----------
  const set = (n, v) => { v = String(v ?? ""); if (n.textContent !== v) n.textContent = v; };
  function make(c) {
    const r = { c: {}, ctl: new AbortController() };
    for (const [k] of COLS) r.c[k] = el("td", { class: "c-" + k });
    r.rk = el("span");
    r.c.rank.append(el("div", { class: "rank-in" }, starBtn(c.mint, r.ctl.signal), r.rk));
    r.av = el("span", { class: "av-slot" });
    r.sym = el("b", { class: "sym" });
    r.nm = el("span", { class: "nm" });
    r.sig = el("span", { class: "sig", html: icon("badge", 14), hidden: true }, el("span", { class: "sr", text: "Signed profile" }));
    r.sus = el("span", { class: "sus-ic", html: icon("alert", 13), hidden: true });
    r.ven = el("span", { class: "ven-slot" });
    r.mAge = el("span", { class: "m-age ago" }); // phones show the age here, next to the name
    r.c.tok.append(el("div", { class: "tok" }, r.av, el("a", { class: "rl names", href: "/t/" + c.mint }, r.sym, r.nm), r.sig, r.sus, r.ven, r.mAge));
    r.px = el("span", { class: "px" });
    r.c.price.append(r.px);
    r.age = el("span", { class: "ago" });
    r.c.age.append(r.age);
    r.tr = el("tr", { "data-mint": c.mint }, Object.values(r.c));
    return r;
  }
  const drop = (m) => { const r = rows.get(m); if (!r) return; r.ctl.abort(); r.tr.remove(); rows.delete(m); };
  signal.addEventListener("abort", () => [...rows.keys()].forEach(drop));

  function flash(n, up) {
    if (reduce.matches) return;
    n.classList.remove("fl-up", "fl-dn");
    void n.offsetWidth; // restart the animation
    n.classList.add(up ? "fl-up" : "fl-dn");
  }

  function update(r, c, animate) {
    const L = r.last || {};
    if (c.image !== L.image || c.symbol !== L.symbol) {
      r.av.replaceChildren(avatar(c));
      r.c.av.replaceChildren(avatar(c));
    }
    set(r.sym, symbolOf(c));
    set(r.nm, nameOf(c));
    r.c.tok.title = `${symbolOf(c)} ${nameOf(c)}`.trim(); // the full name when the cell cuts it short
    r.sig.hidden = !c.profile;
    const why = (c.suspect || []).map((k) => SUS[k] || k).join(". ");
    r.sus.hidden = !why;
    r.sus.title = why ? "Likely fake: " + why : "";
    r.tr.classList.toggle("sus", !!why);
    const vk = `${c.source}${c.complete}${c.curvePct == null ? "" : Math.floor(c.curvePct)}`;
    if (vk !== L.vk) r.ven.replaceChildren(venue(c));
    if (c.createdAt) { r.age.dataset.t = c.createdAt; r.age.title = when(c.createdAt); } // the 1s ticker in common.js keeps it current
    else { delete r.age.dataset.t; r.age.title = "Created before opendex started watching"; }
    set(r.age, c.createdAt ? age(serverNow() - c.createdAt) : "–");
    const shown = price(c.priceUsd);
    if (animate && L.price != null && c.priceUsd != null && shown !== r.px.textContent) flash(r.px, c.priceUsd > L.price);
    set(r.px, shown || "–");
    const t = c.txns?.[win];
    set(r.c.txns, t ? count(t.buys + t.sells) : "–");
    r.c.txns.title = t ? `${count(t.buys)} buys, ${count(t.sells)} sells` : "";
    set(r.c.vol, usd(c.vol?.[win]) || "–");
    const mk = c.makers?.[win];
    set(r.c.makers, mk == null ? "–" : count(mk));
    r.c.makers.title = mk == null ? "Not counted: the indexer hasn't watched this whole window" : "";
    for (const w of WINS) {
      const [txt, cls] = pct(c.change?.[w]);
      set(r.c[w], txt || "–");
      r.c[w].className = `c-${w} ${cls}`;
      r.c[w].title = txt ? "" : "No price from before this window";
    }
    set(r.c.liq, usd(c.liqUsd) || "–");
    set(r.c.mcap, usd(c.mcapUsd) || "–");
    const sk = (c.spark || []).length + ":" + (c.spark || []).at(-1);
    if (sk !== L.sk) r.c.spark.innerHTML = sparkline(c.spark, 84, 24);
    if (c.createdAt) r.mAge.dataset.t = c.createdAt;
    set(r.mAge, c.createdAt ? age(serverNow() - c.createdAt) : "");
    const mkey = [usd(c.mcapUsd), usd(c.vol?.[win]), usd(c.liqUsd)].join();
    // phones: market cap first, liquidity is the one that drops on a narrow screen
    if (mkey !== L.mkey) r.c.meta.replaceChildren(el("span", {}, "MC ", el("b", { text: usd(c.mcapUsd) || "–" })),
      el("span", {}, "Vol ", el("b", { text: usd(c.vol?.[win]) || "–" })), el("span", {}, "Liq ", el("b", { text: usd(c.liqUsd) || "–" })));
    r.last = { price: c.priceUsd, image: c.image, symbol: c.symbol, vk, sk, mkey };
  }

  function sorted(coins) {
    if (!sort) return coins;
    const get = VAL[sort], s = dir === "asc" ? 1 : -1;
    return coins.map((c) => [c, get(c, win)]).sort((a, b) => (a[1] == null) - (b[1] == null) || (a[1] - b[1]) * s).map(([c]) => c);
  }

  function render(coins, live) {
    last = coins;
    const animate = live && !first && !reduce.matches;
    for (const c of coins) {
      let r = rows.get(c.mint);
      if (!r) rows.set(c.mint, (r = make(c)));
      update(r, c, live && !first);
    }
    const list = sorted(coins);
    const before = animate ? new Map([...tbody.children].map((tr) => [tr.dataset.mint, tr.getBoundingClientRect().top])) : null;
    if (first || tbody.querySelector(".sk")) tbody.replaceChildren();
    list.forEach((c, i) => {
      const r = rows.get(c.mint);
      if (tbody.children[i] !== r.tr) tbody.insertBefore(r.tr, tbody.children[i] || null);
      set(r.rk, ranks.get(c.mint) ?? i + 1);
    });
    const keep = new Set(coins.map((c) => c.mint));
    for (const m of [...rows.keys()]) if (!keep.has(m)) drop(m);
    if (before) for (const tr of tbody.children) {
      const was = before.get(tr.dataset.mint), now = tr.getBoundingClientRect().top;
      if (was == null) tr.classList.add("fresh");
      else if (Math.abs(was - now) > 1) tr.animate([{ transform: `translateY(${was - now}px)` }, { transform: "none" }], { duration: 280, easing: "cubic-bezier(.2,.7,.2,1)" });
    }
    table.classList.toggle("no-makers", !coins.some((c) => c.makers?.[win] != null));
    first = false;
  }

  function skeleton() {
    tbody.replaceChildren(...Array.from({ length: 14 }, () => el("tr", { class: "sk", "aria-hidden": "true" }, COLS.map(([k]) => el("td", { class: "c-" + k }, el("i"))))));
  }

  function reset() {
    gen++;
    [...rows.keys()].forEach(drop);
    ranks.clear();
    first = true;
    pages = 1;
    last = [];
    line.hidden = true;
    moreRow.hidden = true;
    skeleton();
    sync();
    load(true);
  }

  // ---------- data ----------
  function query(offset) {
    const u = shared();
    u.delete("w");
    u.set("tab", tab === "trending" ? rank : tab);
    u.set("window", win);
    u.set("limit", String(PAGE));
    u.set("offset", String(offset));
    return "/api/coins?" + u;
  }

  async function load(force) {
    if (paused && !force && !first) { pending = true; return; } // the pause never holds back the first rows
    pending = false;
    const my = gen;
    try {
      let coins;
      if (isWatch) {
        const mints = watch.list();
        coins = mints.length ? (await api("/api/coins?mints=" + mints.join(","))).coins : [];
        total = coins.length;
      } else {
        const res = await Promise.all(Array.from({ length: pages }, (_, i) => api(query(i * PAGE))));
        const seen = new Set();
        coins = [];
        for (const r of res) for (const c of r.coins) if (!seen.has(c.mint)) { seen.add(c.mint); coins.push(c); }
        total = res[0].total;
        hiddenN = res[0].hidden || 0;
      }
      if (my !== gen || (paused && !force && !first)) { pending = true; return; }
      ranks.clear();
      coins.forEach((c, i) => ranks.set(c.mint, i + 1));
      render(coins, true);
      moreRow.hidden = isWatch || coins.length >= total || pages * PAGE >= 5000;
      line.hidden = coins.length > 0;
      noteFakes();
      if (!coins.length) emptyLine();
    } catch (e) {
      if (my !== gen) return;
      if (first) { tbody.replaceChildren(); first = false; }
      line.hidden = false;
      line.replaceChildren(`${rows.size ? "Couldn't refresh." : "Couldn't load coins."} ${e.message} Trying again every 5 seconds.`);
    }
  }

  function noteFakes() {
    const show = (on) => (e) => { e.preventDefault(); if (on) f.suspect = true; else delete f.suspect; reset(); };
    const how = el("a", { href: "/rules#fakes", text: "How we tell" });
    if (f.suspect) fakeNote.replaceChildren("Showing likely fakes, marked ", el("span", { class: "sus-ic", html: icon("alert", 12) }), ". ", el("a", { href: "#", text: "Hide them", onclick: show(false) }), " · ", how);
    else if (hiddenN) fakeNote.replaceChildren(`${count(hiddenN)} likely fake${hiddenN > 1 ? "s" : ""} hidden. `, el("a", { href: "#", text: "Show them", onclick: show(true) }), " · ", how);
    fakeNote.hidden = isWatch || !(f.suspect || hiddenN);
  }

  function emptyLine() {
    if (activeFilters()) return line.replaceChildren("No coins match these filters. ", el("a", { href: location.pathname, text: "Clear filters", onclick: (e) => { e.preventDefault(); clearFilters(); reset(); } }));
    line.replaceChildren(...({
      trending: rank === "volume" ? ["No coin has traded in this window yet."] : ["No coin clears the trending bar right now: 20 trades in the last hour, 5 of them buys, and 1 SOL of liquidity. ", el("a", { href: "/rules#trending", text: "The rules" })],
      new: ["No coins yet. They appear here the moment they trade."],
      graduating: ["No coin on a bonding curve has traded in the last hour."],
      graduated: ["No graduated coins yet."],
      gainers: ["No coin that clears the trending bar has a price change in this window yet."],
      watchlist: ["Your watchlist is empty. Star a coin in any list or on its page and it shows here."],
    })[tab]);
  }

  // pause while the pointer is over the rows, or keyboard focus is inside them
  const hold = (on) => {
    if (paused === on) return;
    paused = on;
    pausedEl.classList.toggle("on", on);
    if (!on && pending) load();
  };
  tbody.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !first) hold(true); });
  tbody.addEventListener("pointerleave", () => hold(tbody.matches(":has(:focus-visible)")));
  tbody.addEventListener("focusin", () => { if (tbody.matches(":has(:focus-visible)")) hold(true); });
  tbody.addEventListener("focusout", (e) => { if (!tbody.contains(e.relatedTarget) && !tbody.matches(":hover")) hold(false); });

  if (isWatch) watch.on(() => { sync(); load(true); }, signal);
  else watch.on(() => sync(), signal);

  // ---------- trending strip ----------
  const stripList = $("ol", strip);
  const drawStrip = (coins) => stripList.replaceChildren(...coins.map((c, i) => {
    const [t, cls] = pct(c.change?.h1);
    return el("li", {}, el("a", { href: "/t/" + c.mint, title: `${symbolOf(c)} ${nameOf(c)}`.trim() },
      el("span", { class: "rk", text: "#" + (i + 1) }), avatar(c), el("b", { text: symbolOf(c) }), el("span", { class: cls, text: t || "–" })));
  }));
  if (stripCache) drawStrip(stripCache);
  else stripList.replaceChildren(...Array.from({ length: 10 }, () => el("li", { class: "sk", "aria-hidden": "true" })));
  stripList.addEventListener("wheel", (e) => { // a mouse wheel scrolls the strip sideways
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && stripList.scrollWidth > stripList.clientWidth) { stripList.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false, signal });
  every(15000, async () => {
    try {
      const { coins } = await api("/api/coins?tab=trending&window=h1&limit=20");
      stripCache = coins;
      drawStrip(coins);
    } catch { if (!stripCache) stripList.replaceChildren(); }
  }, signal);

  skeleton();
  sync();
  every(5000, () => load(), signal);
}

// sort values per column; nulls always sort last
const VAL = {
  price: (c) => c.priceUsd, age: (c) => (c.createdAt ? serverNow() - c.createdAt : null),
  txns: (c, w) => (c.txns?.[w] ? c.txns[w].buys + c.txns[w].sells : null), vol: (c, w) => c.vol?.[w], makers: (c, w) => c.makers?.[w],
  m5: (c) => c.change?.m5, h1: (c) => c.change?.h1, h6: (c) => c.change?.h6, h24: (c) => c.change?.h24, liq: (c) => c.liqUsd, mcap: (c) => c.mcapUsd,
};


/** "10k", "2.5m", "$1,000", "-5%" → numbers; "" → null; anything else → NaN. */
function parseNum(s, signed) {
  s = String(s).trim().replace(/[$,%\s_]/g, "");
  if (!s) return null;
  const m = s.match(signed ? /^(-?\d*\.?\d+)([kmb])?$/i : /^(\d*\.?\d+)([kmb])?$/i);
  if (!m) return NaN;
  return +m[1] * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]?.toLowerCase()] || 1);
}
const isTime = (r) => r.unit === "min" || r.unit === "min ago";
/** A filter input for range r: times take 30, 30m, 2h or 1d and become minutes. */
function parseIn(r, s) {
  if (!isTime(r)) return parseNum(s, r.signed);
  s = String(s).trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  const m = s.match(/^(\d*\.?\d+)(m|min|h|d)?$/);
  return m ? +m[1] * ({ h: 60, d: 1440 }[m[2]] || 1) : NaN;
}
function fmtIn(r, n) {
  if (isTime(r)) return n && n % 1440 === 0 ? n / 1440 + "d" : n && n % 60 === 0 ? n / 60 + "h" : String(n);
  return n < 0 ? "-" + short(-n) : short(n);
}
const short = (n) => (n >= 1e9 && n % 1e7 === 0 ? n / 1e9 + "B" : n >= 1e6 && n % 1e4 === 0 ? n / 1e6 + "M" : n >= 1e3 && n % 10 === 0 ? n / 1e3 + "K" : String(n));


