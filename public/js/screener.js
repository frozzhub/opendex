// The screener: one dense table of coins, refreshed every 5 seconds in place.
import { api, boot, $, el, avatar, price, usd, count, pct, age, every, icon, serverNow, symbolOf, WINS, WIN_LABEL } from "./common.js";

const TABS = [["trending", "Trending"], ["new", "New"], ["volume", "Volume"], ["gainers", "Gainers"]];
const CELLS = ["rank", "icon", "tok", "age", "price", "txns", "vol", "m5", "h1", "h6", "h24", "liq", "mcap"];
const PAGE = 50;
const reduce = matchMedia("(prefers-reduced-motion: reduce)");

export async function mount(root) {
  const url = new URL(location.href);
  let tab = TABS.some(([k]) => k === url.searchParams.get("tab")) ? url.searchParams.get("tab") : "trending";
  let win = WINS.includes(url.searchParams.get("w")) ? url.searchParams.get("w") : "h1";
  let pages = 1, total = 0, first = true, gen = 0;
  const rows = new Map(); // mint → row parts

  root.innerHTML = `
    <section class="intro">
      <div>
        <h1>Every pump.fun coin, listed free.</h1>
        <p>Nobody approves a listing and nobody pays for one. Creators sign their own profiles, and trending follows <a href="/rules">public rules, proved in Lean</a>.</p>
      </div>
      <p class="health num" id="health" hidden></p>
    </section>
    <div class="controls">
      <div class="seg" role="group" aria-label="Sort">${TABS.map(([k, l]) => `<button type="button" data-tab="${k}" aria-pressed="false">${l}</button>`).join("")}</div>
      <div class="seg sm" role="group" aria-label="Time window">${WINS.map((w) => `<button type="button" data-w="${w}" aria-pressed="false">${WIN_LABEL[w]}</button>`).join("")}</div>
    </div>
    <p class="status" id="status" role="status" hidden></p>
    <div class="list" id="list">
      <div class="thead" aria-hidden="true">${CELLS.map((k) => `<span class="c-${k}">${{ rank: "#", icon: "", tok: "Token", age: "Age", price: "Price", txns: "Txns", vol: "Volume", liq: "Liquidity", mcap: "Mcap" }[k] ?? WIN_LABEL[k]}</span>`).join("")}</div>
      <ol class="rows" id="rows"></ol>
    </div>
    <button class="btn ghost more-rows" id="more" type="button" hidden>Show ${PAGE} more</button>`;

  const list = $("#list"), rowsEl = $("#rows"), statusEl = $("#status"), healthEl = $("#health"), moreBtn = $("#more");

  function syncControls() {
    root.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
    root.querySelectorAll("button[data-w]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.w === win)));
    list.dataset.w = win;
    $(".thead .c-txns", list).textContent = "Txns " + WIN_LABEL[win];
    $(".thead .c-vol", list).textContent = "Volume " + WIN_LABEL[win];
    const u = new URL(location.href);
    tab === "trending" ? u.searchParams.delete("tab") : u.searchParams.set("tab", tab);
    win === "h1" ? u.searchParams.delete("w") : u.searchParams.set("w", win);
    history.replaceState(null, "", u.pathname + u.search);
  }

  function skeleton() {
    rowsEl.replaceChildren(...Array.from({ length: 12 }, () =>
      el("li", { class: "sk", "aria-hidden": "true" }, el("span", { class: "row" }, CELLS.map((k) => el("span", { class: "c-" + k }, el("i")))))));
  }

  function reset() {
    gen++;
    rows.clear();
    first = true;
    pages = 1;
    skeleton();
    syncControls();
    load();
  }

  root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { if (tab !== b.dataset.tab) { tab = b.dataset.tab; reset(); } }));
  root.querySelectorAll("button[data-w]").forEach((b) => b.addEventListener("click", () => {
    if (win === b.dataset.w) return;
    win = b.dataset.w;
    if (tab === "volume" || tab === "gainers") return reset(); // the order itself depends on the window
    syncControls();
    load();
  }));
  moreBtn.addEventListener("click", () => { pages++; moreBtn.disabled = true; load().finally(() => (moreBtn.disabled = false)); });

  // ---------- rows ----------
  const set = (n, v) => { v = String(v ?? ""); if (n.textContent !== v) n.textContent = v; };

  function make(c) {
    const r = { cells: {}, last: {} };
    for (const k of CELLS) r.cells[k] = el("span", { class: `c-${k}` + (["icon", "tok"].includes(k) ? "" : " num") });
    r.sym = el("b", { class: "sym" });
    r.nm = el("span", { class: "nm" });
    r.cells.tok.append(r.sym, r.nm);
    r.pb = el("b");
    r.cells.price.append(r.pb);
    r.a = el("a", { class: "row", href: "/t/" + c.mint }, Object.values(r.cells));
    r.li = el("li", {}, r.a);
    r.li.dataset.mint = c.mint;
    return r;
  }

  function flash(n, up) {
    if (reduce.matches) return;
    n.animate([{ backgroundColor: up ? "rgba(60,207,142,.24)" : "rgba(242,107,95,.24)" }, { backgroundColor: "rgba(0,0,0,0)" }], { duration: 1200, easing: "ease-out" });
  }

  function update(r, c, animate) {
    const L = r.last;
    if (c.image !== L.image || c.symbol !== L.symbol) r.cells.icon.replaceChildren(avatar(c));
    set(r.sym, symbolOf(c));
    const nm = (c.name || "").trim();
    set(r.nm, nm.toLowerCase() === symbolOf(c).toLowerCase() ? "" : nm); // "Fartcoin Fartcoin" says it once
    if (c.profile && !r.sig) r.cells.tok.append((r.sig = el("span", { class: "sig", title: "Profile signed by the coin's creator", html: icon("badge", 14) })));
    else if (!c.profile && r.sig) { r.sig.remove(); r.sig = null; }
    set(r.cells.age, c.createdAt ? age(serverNow() - c.createdAt) : ""); // unknown for coins launched before we started watching
    const shown = price(c.priceUsd);
    if (animate && L.price != null && c.priceUsd != null && shown !== r.pb.textContent) flash(r.pb, c.priceUsd > L.price);
    set(r.pb, shown);
    const t = c.txns?.[win];
    set(r.cells.txns, t ? count(t.buys + t.sells) : "");
    set(r.cells.vol, usd(c.vol?.[win]));
    for (const w of WINS) {
      const [txt, cls] = pct(c.change?.[w]);
      set(r.cells[w], txt || "–");
      r.cells[w].className = `c-${w} num ${cls}`;
    }
    set(r.cells.liq, usd(c.liqUsd));
    set(r.cells.mcap, usd(c.mcapUsd));
    const ch = pct(c.change?.[win])[0];
    r.a.setAttribute("aria-label", `${symbolOf(c)}${c.name ? ", " + c.name.trim() : ""}. Price ${price(c.priceUsd)}${ch ? `, ${ch} in ${WIN_LABEL[win]}` : ""}. Volume ${usd(c.vol?.[win]) || "none"}. Market cap ${usd(c.mcapUsd)}.`);
    r.last = { price: c.priceUsd, image: c.image, symbol: c.symbol };
  }

  function render(coins) {
    const animate = !first && !reduce.matches;
    // Hold the order while the pointer is over the table, so a row never slides out from under a click. Values still update.
    const hold = !first && rowsEl.matches(":hover");
    for (const c of coins) {
      let r = rows.get(c.mint);
      if (!r) rows.set(c.mint, (r = make(c)));
      update(r, c, !first);
    }
    if (hold) return;
    const before = animate ? new Map([...rowsEl.children].map((li) => [li.dataset.mint, li.getBoundingClientRect().top])) : null;
    if (first) rowsEl.replaceChildren();
    coins.forEach((c, i) => {
      const r = rows.get(c.mint);
      if (rowsEl.children[i] !== r.li) rowsEl.insertBefore(r.li, rowsEl.children[i] || null);
      set(r.cells.rank, i + 1);
    });
    const keep = new Set(coins.map((c) => c.mint));
    for (const [m, r] of rows) if (!keep.has(m)) { r.li.remove(); rows.delete(m); }
    if (before) for (const li of rowsEl.children) {
      const was = before.get(li.dataset.mint), now = li.getBoundingClientRect().top;
      if (was == null) li.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
      else if (Math.abs(was - now) > 1) li.animate([{ transform: `translateY(${was - now}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.7,.2,1)" });
    }
    first = false;
  }

  async function load() {
    const my = gen;
    try {
      const res = await Promise.all(Array.from({ length: pages }, (_, i) =>
        api(`/api/coins?tab=${tab}&window=${win}&limit=${PAGE}&offset=${i * PAGE}`)));
      if (my !== gen) return;
      const seen = new Set(), coins = [];
      for (const r of res) for (const c of r.coins) if (!seen.has(c.mint)) { seen.add(c.mint); coins.push(c); }
      total = res[0].total;
      render(coins);
      moreBtn.hidden = coins.length >= total || pages * PAGE >= 5000;
      statusEl.hidden = coins.length > 0;
      if (!coins.length) statusEl.textContent = tab === "trending"
        ? "No coin clears the trending bar yet. It takes 20 trades, 5 of them buys, in the last hour, and 1 SOL of liquidity."
        : "No coins yet. They appear here the moment they trade.";
    } catch (e) {
      if (my !== gen) return;
      if (first) rowsEl.replaceChildren();
      statusEl.hidden = false;
      statusEl.textContent = `${rows.size ? "Couldn't refresh." : "Couldn't load coins."} ${e.message} Trying again every 5 seconds.`;
    }
  }

  async function health(live) {
    if (!live) return;
    try {
      const h = await api("/api/health");
      healthEl.hidden = !h.connected;
      if (!h.connected) return;
      const lag = h.lagSec == null ? "" : ` · ${age(h.lagSec)} behind`;
      healthEl.replaceChildren(el("b", { text: "live" }), ` · ${count(h.coinsTracked)} coins · ${count(h.tradesPerMin)} trades/min${lag}`);
    } catch {
      healthEl.hidden = true;
    }
  }

  document.title = "opendex · every pump.fun coin, listed free";
  skeleton();
  syncControls();
  const { live } = await boot();
  every(5000, () => Promise.all([load(), health(live)]));
}
