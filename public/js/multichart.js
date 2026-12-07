// Multichart: 2, 4 or 6 live charts side by side. The coins come from this browser's saved set, else the watchlist,
// else the top of Trending; add more by search, remove one with its ×.
import { api, $, $$, el, avatar, price, usd, pct, icon, symbolOf, nameOf, short, every, watch } from "./common.js";
import { candleChart, RES } from "./chart.js";

const KEY = "opendex.multi";
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && Array.isArray(v.mints) ? v : null; } catch { return null; } };
const fit = (k) => (k <= 2 ? 2 : k <= 4 ? 4 : 6); // the smallest layout that shows every coin
const save = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode: the set lasts this visit */ } };

export async function mount(root, { signal }) {
  document.title = "Multichart · opendex";
  const saved = read();
  let mints = saved ? saved.mints.slice(0, 6) : watch.list().slice(0, 6);
  let n = [2, 4, 6].includes(saved?.n) ? saved.n : fit(mints.length), res = RES.includes(saved?.res) ? saved.res : "5m";
  const keep = () => save({ n, res, mints });

  const seg = (label, items, cur, on) => {
    const g = el("div", { class: "seg", role: "group", "aria-label": label },
      items.map(([v, t]) => el("button", { type: "button", "data-v": v, "aria-pressed": String(String(v) === String(cur)), text: t })));
    g.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || b.getAttribute("aria-pressed") === "true") return;
      $$("button", g).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      on(b.dataset.v);
    });
    return g;
  };
  const input = el("input", { class: "input", type: "search", placeholder: "Add a coin", autocomplete: "off", spellcheck: "false", role: "combobox",
    "aria-label": "Add a coin by mint, symbol or name", "aria-autocomplete": "list", "aria-controls": "mcResults", "aria-expanded": "false" });
  const results = el("div", { class: "pop results", id: "mcResults", role: "listbox", "aria-label": "Coins to add", hidden: true });
  const grid = el("div", { class: "mc-grid" });
  const none = el("p", { class: "mc-none", hidden: true });
  root.append(el("section", { class: "mc" },
    el("div", { class: "mc-bar" }, el("h1", { text: "Multichart" }),
      seg("Charts", [[2, "2"], [4, "4"], [6, "6"]], n, (v) => { n = +v; keep(); layout(); }),
      seg("Candle size", RES.map((r) => [r, r]), res, (v) => { res = v; keep(); cells.forEach((c) => c.chart?.setRes(res)); }),
      el("div", { class: "mc-add" }, el("span", { class: "s-ico", html: icon("search", 16) }), input, results)),
    none, grid));

  // ---------- cells ----------
  let cells = [];
  function layout() {
    cells.forEach((c) => c.ctl.abort());
    grid.style.setProperty("--cols", n === 2 ? 2 : n === 4 ? 2 : 3);
    const shown = mints.slice(0, n);
    none.hidden = shown.length > 0;
    none.textContent = "No coins yet. Add one with the search above, or star coins on the screener and they show here.";
    cells = shown.map((mint) => {
      const ctl = new AbortController();
      signal.addEventListener("abort", () => ctl.abort(), { once: true });
      const chartBox = el("div", { class: "mc-chart" });
      const cell = { mint, ctl, chartBox, t: el("a", { class: "t", href: "/t/" + mint }, el("span", { class: "av fb", text: "?" }), el("span", { class: "sym", text: short(mint) })),
        p: el("span", { class: "p" }), c: el("span", { class: "c" }) };
      const rm = el("button", { class: "icon-btn", type: "button", "aria-label": "Remove from multichart", title: "Remove", html: icon("x", 16) });
      rm.addEventListener("click", () => { mints = mints.filter((m) => m !== mint); keep(); layout(); });
      cell.n = el("div", { class: "mc-cell" }, el("div", { class: "mc-head" }, cell.t, cell.p, cell.c, el("span", { class: "sp" }), rm), chartBox);
      candleChart(chartBox, { mint, res, signal: ctl.signal, view: () => ({ k: 1, volK: 1, fmt: (x) => price(x, ""), volFmt: usd }) }).then((c) => { cell.chart = c; });
      return cell;
    });
    const empty = Array.from({ length: shown.length ? n - shown.length : 0 }, () => el("div", { class: "mc-cell mc-empty", text: "Add a coin with the search above." }));
    grid.replaceChildren(...cells.map((c) => c.n), ...empty);
    heads();
  }
  async function heads() {
    if (!cells.length) return;
    let coins;
    try { ({ coins } = await api("/api/coins?mints=" + cells.map((c) => c.mint).join(","))); } catch { return; }
    for (const c of coins) {
      const cell = cells.find((x) => x.mint === c.mint);
      if (!cell) continue;
      if (cell.img !== c.image || !cell.named) {
        cell.img = c.image;
        cell.named = true;
        cell.t.replaceChildren(avatar(c), el("span", { class: "sym", text: symbolOf(c) }));
        cell.t.title = `${symbolOf(c)} ${nameOf(c)}`.trim();
      }
      cell.p.textContent = price(c.priceUsd) || "–";
      const [t, cls] = pct(c.change?.h24 ?? c.change?.h1);
      cell.c.className = "c " + cls;
      cell.c.textContent = t ? `${t} ${c.change?.h24 != null ? "24H" : "1H"}` : "";
    }
  }

  // ---------- add by search ----------
  let timer, seq = 0, sel = -1;
  const rows = () => $$(".r", results);
  const hide = () => { results.hidden = true; results.replaceChildren(); sel = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  const mark = (i) => { rows().forEach((a, j) => a.setAttribute("aria-selected", String(j === i))); sel = i; if (rows()[i]) input.setAttribute("aria-activedescendant", rows()[i].id); };
  const add = (mint) => {
    hide();
    input.value = "";
    if (mints.includes(mint)) return;
    mints = [mint, ...mints].slice(0, 6);
    if (mints.length > n) n = mints.length <= 4 ? 4 : 6;
    keep();
    $$(".mc-bar .seg")[0].querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.v === n)));
    layout();
  };
  async function run() {
    const q = input.value.trim(), my = ++seq;
    if (!q) return hide();
    try {
      const { coins } = await api("/api/search?q=" + encodeURIComponent(q));
      if (my !== seq) return;
      results.replaceChildren(...(coins.length ? coins.map((c, i) => el("button", { type: "button", class: "r", id: "mcr" + i, role: "option", "aria-selected": "false", onclick: () => add(c.mint) },
        avatar(c), el("span", { class: "t" }, el("b", { text: symbolOf(c) }), el("small", { text: nameOf(c) || short(c.mint) })),
        el("span", { class: "v" }, price(c.priceUsd), el("small", { text: usd(c.mcapUsd) ? "Mcap " + usd(c.mcapUsd) : "" })))) : [el("p", { text: `No coin matches “${q}”.` })]));
      results.hidden = false;
      input.setAttribute("aria-expanded", "true");
      if (coins.length) mark(0);
    } catch (e) {
      if (my !== seq) return;
      results.replaceChildren(el("p", { text: e.status === 429 ? "Too many searches. Wait a moment." : e.message }));
      results.hidden = false;
    }
  }
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 150); });
  input.addEventListener("keydown", (e) => {
    const k = rows().length;
    if (e.key === "ArrowDown" && k) { e.preventDefault(); mark((sel + 1) % k); }
    else if (e.key === "ArrowUp" && k) { e.preventDefault(); mark((sel - 1 + k) % k); }
    else if (e.key === "Enter" && sel >= 0 && rows()[sel]) { e.preventDefault(); rows()[sel].click(); }
    else if (e.key === "Escape") hide();
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".mc-add")) hide(); }, { signal });

  // nothing saved and no watchlist: start from the top of Trending, without saving it as the user's choice
  if (!mints.length && !saved) {
    try { mints = (await api("/api/coins?tab=trending&window=h1&limit=6")).coins.map((c) => c.mint); n = fit(mints.length); } catch { /* the empty line explains */ }
    if (signal.aborted) return;
  }
  layout();
  every(5000, heads, signal);
}
