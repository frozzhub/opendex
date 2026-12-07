// Pulse: three live columns, the way Axiom and GMGN show a launchpad. New coins, coins near the end of their curve,
// and coins that just graduated. A column holds still while the pointer is over it.
import { api, $, el, avatar, price, usd, count, pct, age, ago, every, icon, serverNow, symbolOf, nameOf, onCurve, starBtn } from "./common.js";

const COLS = [
  ["new", "New", "sprout", "m5", "No coins yet. They appear here the moment they trade."],
  ["graduating", "Graduating", "gauge", "h1", "No coin on a bonding curve has traded in the last hour."],
  ["graduated", "Graduated", "cap", "h1", "No graduated coins yet."],
];

export function mount(root, { signal }) {
  document.title = "Pulse · opendex";
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const wrap = el("div", { class: "pulse", "data-col": "new" });
  const tabs = el("div", { class: "seg", role: "group", "aria-label": "Column" },
    COLS.map(([k, label], i) => el("button", { type: "button", "data-col": k, "aria-pressed": String(i === 0), text: label })));
  tabs.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    wrap.dataset.col = b.dataset.col;
    for (const x of tabs.children) x.setAttribute("aria-pressed", String(x === b));
  });
  root.append(el("h1", { class: "sr", text: "Pulse" }), el("div", { class: "p-tabs" }, tabs), wrap);

  for (const [key, label, ico, win, empty] of COLS) {
    const paused = el("span", { class: "paused", role: "status", html: icon("pause", 13) }, "Paused");
    const list = el("ol", { class: "p-list", "aria-label": label });
    wrap.append(el("section", { class: "p-col", "data-col": key },
      el("header", { class: "p-head" }, el("h2", { html: icon(ico, 16) }, label), paused), list));
    list.replaceChildren(...Array.from({ length: 8 }, () => el("li", { class: "p-card sk", "aria-hidden": "true" }, el("i", { style: "grid-column:2;width:60%" }), el("i", { style: "grid-column:2;width:40%" }))));

    const cards = new Map(); // mint -> { li, ctl, ... }
    let hold = false, waiting = null, firstDraw = true;
    function card(c) {
      const r = { ctl: new AbortController(), av: el("div", { class: "p-av" }), sym: el("b", { class: "sym" }), nm: el("span", { class: "nm" }),
        px: el("b"), ch: el("small"), stats: el("div", { class: "p-stats" }), bar: el("div", { class: "p-bar" }) };
      r.li = el("li", { class: "p-card" }, r.av,
        el("div", { class: "p-l1" }, el("a", { class: "rl", href: "/t/" + c.mint }, r.sym), r.nm, c.createdAt ? ago(c.createdAt) : null),
        el("div", { class: "p-r" }, r.px, r.ch), r.stats, r.bar, starBtn(c.mint, r.ctl.signal));
      return r;
    }
    function fill(r, c) {
      if (r.img !== c.image) { r.img = c.image; r.av.replaceChildren(avatar(c)); }
      r.sym.textContent = symbolOf(c);
      r.nm.textContent = nameOf(c);
      r.li.title = `${symbolOf(c)} ${nameOf(c)}`.trim();
      r.px.textContent = price(c.priceUsd) || "–";
      const [t, cls] = pct(c.change?.[win]);
      r.ch.className = cls;
      r.ch.textContent = t ? `${t} ${win === "m5" ? "5M" : "1H"}` : "–";
      const tx = c.txns?.[win];
      r.stats.replaceChildren(
        el("span", {}, "Mcap ", el("b", { text: usd(c.mcapUsd) || "–" })),
        el("span", {}, "Vol ", el("b", { text: usd(c.vol?.[win]) || "–" })),
        el("span", {}, "Txns ", el("b", { text: tx ? count(tx.buys + tx.sells) : "–" })),
        el("span", {}, "Liq ", el("b", { text: usd(c.liqUsd) || "–" })));
      if (onCurve(c)) {
        const p = c.curvePct ?? 0;
        r.bar.replaceChildren(el("i", { style: `--p:${p}%`, role: "img", "aria-label": `Bonding curve ${p.toFixed(1)}% sold` }), el("span", { text: Math.floor(p) + "%" }));
      } else {
        r.bar.replaceChildren(c.completedAt ? `Graduated ${age(serverNow() - c.completedAt)} ago` : "");
      }
    }
    function draw(coins) {
      if (firstDraw) list.replaceChildren();
      const keep = new Set(coins.map((c) => c.mint));
      for (const [m, r] of cards) if (!keep.has(m)) { r.ctl.abort(); r.li.remove(); cards.delete(m); }
      coins.forEach((c, i) => {
        let r = cards.get(c.mint);
        if (!r) { cards.set(c.mint, (r = card(c))); if (!firstDraw && !reduce.matches) r.li.classList.add("fresh"); }
        fill(r, c);
        if (list.children[i] !== r.li) list.insertBefore(r.li, list.children[i] || null);
      });
      $(".none", list)?.remove();
      if (!coins.length) list.append(el("li", { class: "one-line none", text: empty }));
      firstDraw = false;
    }
    list.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") { hold = true; paused.classList.add("on"); } });
    list.addEventListener("pointerleave", () => { hold = false; paused.classList.remove("on"); if (waiting) { draw(waiting); waiting = null; } });
    signal.addEventListener("abort", () => cards.forEach((r) => r.ctl.abort()));
    every(4000, async () => {
      let coins;
      try { ({ coins } = await api(`/api/coins?tab=${key}&window=${win}&limit=40`)); } catch (e) {
        if (firstDraw) { list.replaceChildren(el("li", { class: "one-line none", text: `Couldn't load this column. ${e.message}` })); }
        return;
      }
      if (hold && !firstDraw) waiting = coins; else draw(coins);
    }, signal);
  }
}
