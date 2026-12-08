// A coin: header, chart and the Transactions / Top traders / Holders tabs on the left, the info panel on the right
// (its own tab on narrow screens). Every figure comes from /api/coin, /candles, /trades, /traders and /holders.
import { api, $, $$, el, avatar, ring, price, priceSol, usd, count, pct, amount, sol, when, ago, every, icon, short, symbolOf, nameOf, onCurve,
  serverNow, WINS, WIN_LABEL, WIN_SEC, copyBtn, starBtn, profileBlock, ROLE, fieldsHash, sha256Hex, b64decode, ed25519Verify } from "./common.js";
import { candleChart, RES } from "./chart.js";

const solscan = (kind, id) => `https://solscan.io/${kind}/${id}`;
const narrow = matchMedia("(max-width: 1099px)");
const child = (signal) => { const c = new AbortController(); signal.addEventListener("abort", () => c.abort(), { once: true }); return c; };

export async function mount(root, { mint, signal }) {
  document.title = "Coin · opendex";
  root.replaceChildren(el("div", { class: "coin", "aria-busy": "true" }, el("div", { class: "c-main" },
    el("div", { class: "c-head" }, el("span", { class: "av fb c-sk" }), el("i", { class: "sk-bar" })), el("div", { class: "chart" }))));
  // keep asking until the coin answers: a 404 is a coin that hasn't traded yet, which opens by itself when it does
  const poll = child(signal);
  const first = await new Promise((done) => {
    let shown = "";
    every(5000, async () => {
      try { const d = await api(`/api/coin/${mint}`); poll.abort(); done(d); }
      catch (e) {
        const s = e.status === 404 ? "404" : "err " + e.message;
        if (s !== shown) { shown = s; root.replaceChildren(e.status === 404 ? notSeen(mint) : failed(e)); }
      }
    }, poll.signal);
  });
  if (!signal.aborted) draw(root, mint, first, signal);
}

function notSeen(mint) {
  document.title = "Not seen yet · opendex";
  return el("section", { class: "not-seen" },
    el("h1", { text: "opendex hasn't seen this coin trade yet." }),
    el("p", { text: `Every pump.fun and PumpSwap coin is listed from its first trade. ${short(mint, 6)} hasn't traded since the indexer started, or it trades somewhere opendex doesn't read. This page opens by itself when it does.` }),
    el("div", { class: "row" },
      el("a", { class: "btn ghost", href: "/", html: icon("back", 16) + "Screener" }),
      el("a", { class: "btn ghost", href: solscan("token", mint), target: "_blank", rel: "noopener", html: "Solscan" + icon("ext", 14) })));
}
const failed = (e) => el("section", { class: "not-seen" }, el("h1", { text: "Couldn't load this coin." }), el("p", { text: `${e.message} Trying again every 5 seconds.` }));

function draw(root, mint, first, signal) {
  let { coin, profile, flags } = first;
  let tab = narrow.matches ? "info" : "txns", win = "h1", mode = "price", unit = "usd", devMarks = true;
  let maker = null, side = "", minUsd = null, devOnly = false, chart = null;
  const sym = () => symbolOf(coin);
  const solUsd = () => (coin.priceSol ? coin.priceUsd / coin.priceSol : null);

  // ---------- header ----------
  const av = avatar(coin), avBox = el("div", { class: "ch-av" }, av);
  const h1 = el("h1"), nm = el("span", { class: "nm" }), venueEl = el("span");
  const head = el("header", { class: "c-head" }, avBox,
    el("div", { class: "c-id" }, h1, nm, el("div", { class: "meta" }, venueEl,
      coin.createdAt ? el("span", {}, "Created ", ago(coin.createdAt, " ago")) : null,
      copyBtn(mint, "Copy contract address", "ca", 13, [short(mint, 4)]))),
    el("div", { class: "c-acts" }, starBtn(mint, signal), copyBtn(() => location.href, "Copy link to this page", "icon-btn", 16, [], "share")));
  const pxB = el("b"), pxCh = el("span"), pxSol = el("small");
  const priceBlock = el("div", { class: "ch-price" }, pxB, pxCh, pxSol);
  const fakeEl = el("p", { class: "c-fake", role: "note", hidden: true }); // the fake-coin rules this coin trips, above the fold

  // ---------- chart and its tools ----------
  const seg = (label, items, cur, on, cls = "seg") => {
    const g = el("div", { class: cls, role: "group", "aria-label": label },
      items.map(([v, t]) => el("button", { type: "button", "data-v": v, "aria-pressed": String(v === cur), text: t })));
    g.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || b.getAttribute("aria-pressed") === "true") return;
      $$("button", g).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      on(b.dataset.v);
    });
    return g;
  };
  const legend = el("span", { class: "legend", "aria-hidden": "true" });
  const devTgl = el("button", { class: "tgl", type: "button", "aria-pressed": "true", title: "Mark the creator's trades on the chart" }, el("i"), "Dev trades");
  devTgl.addEventListener("click", () => { devMarks = !devMarks; devTgl.setAttribute("aria-pressed", String(devMarks)); marks(); });
  const unitSeg = seg("Currency", [["usd", "USD"], ["sol", "SOL"]], unit, (v) => { unit = v; chart?.rescale(); });
  const tools = el("div", { class: "c-tools" },
    seg("Candle size", RES.map((r) => [r, r]), "1m", (v) => chart?.setRes(v)),
    el("span", { class: "sep" }),
    seg("Chart shows", [["price", "Price"], ["mcap", "MCap"]], mode, (v) => { mode = v; chart?.rescale(); }),
    unitSeg, el("span", { class: "sep" }), devTgl, legend);
  const chartBox = el("section", { class: "chart", "aria-label": "Price chart" });
  const view = () => {
    const s = unit === "sol" && solUsd() ? 1 / solUsd() : 1, m = mode === "mcap" && coin.priceUsd ? coin.mcapUsd / coin.priceUsd : 1;
    return { k: s * m, volK: s, fmt: mode === "mcap" ? (unit === "sol" ? amount : usd) : (n) => price(n, ""), volFmt: unit === "sol" ? (n) => sol(n) + " SOL" : usd };
  };
  candleChart(chartBox, { mint, res: "1m", signal, view, legend }).then((c) => { chart = c; marks(); });

  // ---------- tabs ----------
  const TABS = [["info", "Info", "Info"], ["txns", "Transactions", "Txns"], ["traders", "Top traders", "Traders"], ["holders", "Holders", "Holders"]];
  const tabBtns = TABS.map(([k, long, s]) => el("button", { type: "button", role: "tab", id: "tab-" + k, "data-tab": k, "aria-controls": "panel-" + k },
    el("span", { class: "l", text: long }), el("span", { class: "s", text: s })));
  const tablist = el("div", { role: "tablist", "aria-label": "Coin details" }, tabBtns);
  const tabTools = el("div", { class: "tools" });
  const panels = Object.fromEntries(["txns", "traders", "holders"].map((k) => [k, el("div", { role: "tabpanel", id: "panel-" + k, "aria-labelledby": "tab-" + k, hidden: true })]));
  const info = el("aside", { class: "info", id: "panel-info", "aria-label": "Coin info" });

  const page = el("div", { class: "coin" },
    el("div", { class: "c-main" }, head, fakeEl, priceBlock, tools, chartBox,
      el("p", { class: "attrib" }, "Candles from the on-chain trades opendex has seen. Chart by ", el("a", { href: "https://www.tradingview.com/", target: "_blank", rel: "noopener", text: "TradingView Lightweight Charts" }), "."),
      el("div", { class: "c-tabs" }, tablist, tabTools), el("div", { class: "c-panels" }, Object.values(panels))),
    info);
  root.replaceChildren(page);

  let tabCtl = null;
  function setTab(k, focus) {
    tab = k;
    page.dataset.tab = k;
    tabBtns.forEach((b) => {
      const on = b.dataset.tab === k;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
    for (const [n, p] of Object.entries(panels)) p.hidden = n !== k;
    drawTools();
    tabCtl?.abort();
    tabCtl = child(signal);
    if (k === "traders") every(10000, loadTraders, tabCtl.signal);
    if (k === "holders") every(60000, loadHolders, tabCtl.signal);
  }
  tablist.addEventListener("click", (e) => { const b = e.target.closest("[role=tab]"); if (b && b.dataset.tab !== tab) setTab(b.dataset.tab); });
  tablist.addEventListener("keydown", (e) => {
    const vis = tabBtns.filter((b) => b.offsetParent !== null); // the Info tab only shows on narrow screens
    const i = vis.indexOf(document.activeElement);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: vis.length - 1 }[e.key];
    if (to == null || i < 0) return;
    e.preventDefault();
    setTab(vis[(to + vis.length) % vis.length].dataset.tab, true);
  });
  narrow.addEventListener("change", () => { if (!narrow.matches && tab === "info") setTab("txns"); }, { signal });

  // ---------- transactions ----------
  const pausedEl = el("span", { class: "paused", role: "status", html: icon("pause", 13) }, "Paused");
  const sideSeg = seg("Trade type", [["", "All"], ["buy", "Buys"], ["sell", "Sells"]], "", (v) => { side = v; drawTrades(); }, "seg up-dn");
  const minIn = el("input", { class: "input", inputmode: "decimal", placeholder: "Min USD", "aria-label": "Smallest trade to show, in USD", autocomplete: "off" });
  minIn.addEventListener("input", () => { const v = parseFloat(minIn.value.replace(/[$,\s]/g, "")); minUsd = v > 0 ? v : null; drawTrades(); });
  const devOnlyTgl = el("button", { class: "tgl", type: "button", "aria-pressed": "false", title: "Show only the creator's trades" }, el("i"), "Dev only");
  devOnlyTgl.addEventListener("click", () => { devOnly = !devOnly; devOnlyTgl.setAttribute("aria-pressed", String(devOnly)); drawTrades(); });
  function drawTools() {
    const chip = maker ? el("span", { class: "chip" }, "Maker ", el("b", { text: short(maker, 4), title: maker }),
      el("button", { type: "button", "aria-label": "Show every maker", title: "Show every maker", html: icon("x", 14), onclick: () => setMaker(null) })) : null;
    tabTools.replaceChildren(...(tab === "txns" ? [pausedEl, chip, devOnlyTgl, sideSeg, el("label", { class: "min" }, minIn)].filter(Boolean) : []));
  }
  function setMaker(w) {
    maker = w;
    drawTools();
    drawTrades();
    marks();
    if (w && tab !== "txns") setTab("txns");
  }

  const tbody = el("tbody");
  const head8 = [["Date", "t-date l"], ["Type", "t-type l"], ["USD", "t-usd"], [sym(), "t-tok c-hide"], ["SOL", "t-sol"], ["Price", "t-price c-hide"], ["Maker", "t-maker"], ["Txn", "t-txn"]];
  panels.txns.append(el("table", { class: "dt" }, el("caption", { class: "sr", text: "Recent trades" }),
    el("thead", {}, el("tr", {}, head8.map(([t, c]) => el("th", { scope: "col", class: c, title: t === sym() ? t : null, text: t })))), tbody));
  let trades = [], shownTrades = null, tradesPaused = false, tradesWaiting = false;
  const rowsBySig = new Map();
  const usdOf = (t) => (solUsd() ? t.sol * solUsd() : t.tokens * t.priceUsd);
  const who = (w, dev, title) => el("button", { type: "button", class: "who", title }, short(w, 4), dev ? el("span", { class: "dev", text: "DEV" }) : null);
  function tradeRow(t) {
    const buy = t.side === "buy", cls = buy ? "up" : "down", w = who(t.user, t.dev, `Show only this wallet's trades\n${t.user}`);
    w.addEventListener("click", () => setMaker(t.user));
    return el("tr", {},
      el("td", { class: "l" }, ago(t.t)),
      el("td", { class: "l " + cls, text: buy ? "Buy" : "Sell" }),
      el("td", { class: cls, text: usd(usdOf(t)) }),
      el("td", { class: "c-hide", text: amount(t.tokens) }),
      el("td", { text: sol(t.sol) }),
      el("td", { class: "c-hide", text: price(t.priceUsd) }),
      el("td", {}, w),
      el("td", {}, el("a", { class: "tx", href: solscan("tx", t.sig), target: "_blank", rel: "noopener", title: "View on Solscan", "aria-label": "View transaction on Solscan", html: icon("ext", 14) })));
  }
  function drawTrades() {
    if (shownTrades === null) return;
    const list = shownTrades.filter((t) => (!maker || t.user === maker) && (!side || t.side === side) && (!devOnly || t.dev) && (minUsd == null || usdOf(t) >= minUsd));
    const fresh = rowsBySig.size > 0;
    const nodes = list.map((t) => {
      let n = rowsBySig.get(t.sig);
      if (!n) { rowsBySig.set(t.sig, (n = tradeRow(t))); if (fresh) n.classList.add("fresh"); }
      return n;
    });
    const keep = new Set(shownTrades.map((t) => t.sig));
    for (const s of rowsBySig.keys()) if (!keep.has(s)) rowsBySig.delete(s);
    if (!list.length) {
      const why = shownTrades.length ? "No trades match these filters." : "No recent trades. opendex keeps the last 50 trades of each coin that traded in the past hour.";
      tbody.replaceChildren(el("tr", { class: "none" }, el("td", { colspan: 8, class: "l", text: why })));
      return;
    }
    $(".none", tbody)?.remove();
    nodes.forEach((n, i) => { if (tbody.children[i] !== n) tbody.insertBefore(n, tbody.children[i] || null); });
    while (tbody.children.length > nodes.length) tbody.lastElementChild.remove();
  }
  tbody.replaceChildren(...Array.from({ length: 8 }, () => el("tr", { class: "sk", "aria-hidden": "true" }, head8.map(([, c]) => el("td", { class: c.includes("c-hide") ? "c-hide" : null }, el("i"))))));
  // the list holds still under the pointer, as the screener does
  const hold = (on) => {
    if (tradesPaused === on) return;
    tradesPaused = on;
    pausedEl.classList.toggle("on", on);
    if (!on && tradesWaiting) { tradesWaiting = false; shownTrades = trades; drawTrades(); }
  };
  tbody.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && shownTrades) hold(true); });
  tbody.addEventListener("pointerleave", () => hold(false));
  every(3000, async () => {
    try { ({ trades } = await api(`/api/trades/${mint}`)); } catch { return; }
    marks();
    if (tradesPaused) { tradesWaiting = true; return; }
    shownTrades = trades;
    drawTrades();
  }, signal);

  // chart markers: the creator's trades, and the trades of the maker picked in the table
  function marks() {
    chart?.setMarkers([
      ...(devMarks ? trades.filter((t) => t.dev).map((t) => ({ t: t.t, side: t.side, label: "Dev" })) : []),
      ...(maker ? trades.filter((t) => t.user === maker && !t.dev).map((t) => ({ t: t.t, side: t.side, label: "" })) : []),
    ]);
  }

  // ---------- top traders ----------
  async function loadTraders() {
    const p = panels.traders;
    try {
      const r = await api(`/api/traders/${mint}`);
      if (!r.traders.length) return p.replaceChildren(el("p", { class: "panel-note", text: "No wallet totals yet. They build up from the trades opendex sees." }));
      const cols = [["#", "t-rank l"], ["Wallet", "t-w l"], ["Bought", "t-b"], ["Sold", "t-b"], ["Net", "t-b"], ["Txns", "t-x c-hide"], ["Last trade", "t-last c-hide"], ["", "t-txn"]];
      p.replaceChildren(
        el("p", { class: "panel-note" }, "Totals since ", el("b", { text: when(r.since) }), ". Net is sold minus bought at today's SOL price: cash flow, not profit."),
        el("table", { class: "dt" }, el("caption", { class: "sr", text: "Top traders" }),
          el("thead", {}, el("tr", {}, cols.map(([t, c]) => el("th", { scope: "col", class: c, text: t })))),
          el("tbody", {}, r.traders.map((t, i) => {
            const w = who(t.wallet, t.dev, `Show this wallet's trades\n${t.wallet}`);
            w.addEventListener("click", () => setMaker(t.wallet));
            const net = t.netUsd, netCls = net > 0 ? "up" : net < 0 ? "down" : "";
            return el("tr", {},
              el("td", { class: "l muted", text: String(i + 1) }),
              el("td", { class: "l" }, w),
              el("td", { title: `${sol(t.boughtSol)} SOL for ${amount(t.tokensBought)} ${sym()}` }, usd(t.boughtUsd) || "–"),
              el("td", { title: `${sol(t.soldSol)} SOL for ${amount(t.tokensSold)} ${sym()}` }, usd(t.soldUsd) || "–"),
              el("td", { class: netCls, text: (net > 0 ? "+" : "") + usd(net) }),
              el("td", { class: "c-hide" }, el("span", { class: "up", text: count(t.buys) }), " / ", el("span", { class: "down", text: count(t.sells) })),
              el("td", { class: "c-hide" }, ago(t.lastT, " ago")),
              el("td", {}, el("a", { class: "tx", href: solscan("account", t.wallet), target: "_blank", rel: "noopener", title: "Wallet on Solscan", "aria-label": "Wallet on Solscan", html: icon("ext", 14) })));
          }))));
    } catch (e) {
      if (!$("table", p)) p.replaceChildren(el("p", { class: "panel-note", text: `Couldn't load top traders. ${e.message}` }));
    }
  }

  // ---------- holders: the 20 largest accounts, from RPC ----------
  async function loadHolders() {
    const p = panels.holders;
    if (!p.firstChild) p.append(el("p", { class: "panel-note", text: "Reading the largest holders from the chain." }));
    try {
      const r = await api(`/api/holders/${mint}`);
      const max = Math.max(...r.holders.map((h) => h.pct), 0.0001);
      const LAB = { curve: "Bonding curve", pool: "PumpSwap pool" };
      p.replaceChildren(
        el("p", { class: "panel-note" }, "The top 10 hold ", el("b", { text: r.top10Pct.toFixed(2) + "%" }), " of the supply, leaving out the bonding curve and pool. Read from the chain ", ago(r.at, " ago"), "."),
        el("table", { class: "dt" }, el("caption", { class: "sr", text: "Largest holders" }),
          el("thead", {}, el("tr", {}, [["#", "t-rank l"], ["Owner", "t-w l"], ["Amount", "t-amt"], ["Share", "t-share"], ["", "t-txn"]].map(([t, c]) => el("th", { scope: "col", class: c, text: t })))),
          el("tbody", {}, r.holders.map((h, i) => {
            const owner = h.owner || h.account;
            let w;
            if (h.label) w = el("span", { class: "who" }, short(owner, 4), el("span", { class: "lab", text: LAB[h.label] }));
            else { w = who(owner, false, `Show this wallet's trades\n${owner}`); w.addEventListener("click", () => setMaker(owner)); }
            return el("tr", {},
              el("td", { class: "l muted", text: String(i + 1) }),
              el("td", { class: "l" }, w),
              el("td", { text: amount(h.amount) }),
              el("td", {}, el("span", { class: "bar-pct" }, h.pct.toFixed(2) + "%", el("i", { style: `--p:${((h.pct / max) * 100).toFixed(1)}%` }))),
              el("td", {}, el("a", { class: "tx", href: solscan("account", owner), target: "_blank", rel: "noopener", title: "Owner on Solscan", "aria-label": "Owner on Solscan", html: icon("ext", 14) })));
          }))));
    } catch (e) {
      const why = e.status === 503 ? "Holder data is busy. Try again in a minute." : e.status === 429 ? "Too many requests from this connection. Wait a minute."
        : e.status === 502 ? "Couldn't read holders from the chain just now." : e.message;
      const note = $(".panel-note", p);
      if ($("table", p)) note.replaceChildren(why, " Showing the last answer.");
      else note.textContent = why;
    }
  }

  // ---------- info panel ----------
  const profEl = el("div");
  const box = (label) => { const b = el("b"); return [el("div", { class: "box" }, el("span", { class: "lbl", text: label }), b), b]; };
  const [bUsd, vUsd] = box("Price USD"), [bSol, vSol] = box("Price SOL"), [bLiq, vLiq] = box("Liquidity"), [bMc, vMc] = box("Mcap");
  const winBtns = WINS.map((w) => el("button", { type: "button", "data-w": w }, el("span", { class: "lbl", text: WIN_LABEL[w] }), el("b")));
  const winsEl = el("div", { class: "wins", role: "group", "aria-label": "Window for the numbers below" }, winBtns);
  winsEl.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { win = b.dataset.w; paintStats(); } });
  const split = (label, a, b) => {
    const r = { tot: el("b"), a: el("b"), b: el("b"), ratio: el("div", { class: "ratio" }, el("i"), el("i")) };
    r.n = el("div", { class: "split" }, el("div", { class: "tot" }, el("span", { class: "lbl", text: label }), r.tot),
      el("div", { class: "bs" }, el("span", {}, el("span", { class: "lbl", text: a }), r.a), el("span", {}, el("span", { class: "lbl", text: b }), r.b)), r.ratio);
    return r;
  };
  const sTx = split("Txns", "Buys", "Sells"), sVol = split("Volume", "Buy vol", "Sell vol"), sMk = split("Makers", "Buyers", "Sellers");
  const curveEl = el("div", { class: "i-sec" });
  const quiet = [coin.source === "pump" ? ["pump.fun", `https://pump.fun/coin/${mint}`] : null, ["Solscan", solscan("token", mint)], ["Search on X", `https://x.com/search?q=${mint}&f=live`]].filter(Boolean);
  const facts = el("dl", { class: "facts" });
  const audit = el("ul", { class: "audit" });
  info.append(profEl,
    el("div", { class: "i-sec" }, el("div", { class: "boxes i-px", style: "--n:2" }, bUsd, bSol), el("div", { class: "boxes", style: "--n:2" }, bLiq, bMc)),
    el("div", { class: "i-sec" }, winsEl, sTx.n, sVol.n, sMk.n),
    curveEl,
    el("div", { class: "i-sec" }, el("div", { class: "acts", style: `--n:${quiet.length}` },
      el("a", { class: "btn wide", href: `https://jup.ag/swap/SOL-${mint}`, target: "_blank", rel: "noopener", html: icon("swap", 16) + "Swap on Jupiter" }),
      quiet.map(([t, href]) => el("a", { class: "btn quiet", href, target: "_blank", rel: "noopener", text: t })))),
    el("div", { class: "i-sec" }, el("h2", { class: "i-h", text: "Pair" }), facts),
    el("div", { class: "i-sec" }, el("h2", { class: "i-h", text: "Audit" }), audit));

  const setRatio = (r, a, b) => {
    const none = a == null || b == null || a + b <= 0;
    r.classList.toggle("none", none);
    r.children[0].style.flexGrow = none ? 1 : a;
    r.children[1].style.flexGrow = none ? 0 : b;
    r.children[1].hidden = none;
  };
  const dash = (s) => s || "–";
  function paintStats() {
    winBtns.forEach((b) => {
      const w = b.dataset.w, [t, cls] = pct(coin.change?.[w]);
      b.setAttribute("aria-pressed", String(w === win));
      b.lastChild.textContent = t || "–";
      b.lastChild.className = cls;
    });
    const st = coin.stats?.[win] || {}, tx = coin.txns?.[win];
    sTx.tot.textContent = tx ? count(tx.buys + tx.sells) : "–";
    sTx.a.textContent = tx ? count(tx.buys) : "–";
    sTx.b.textContent = tx ? count(tx.sells) : "–";
    setRatio(sTx.ratio, tx?.buys, tx?.sells);
    sVol.tot.textContent = dash(usd(coin.vol?.[win]));
    sVol.a.textContent = dash(usd(st.buyVolUsd));
    sVol.b.textContent = dash(usd(st.sellVolUsd));
    setRatio(sVol.ratio, st.buyVolUsd, st.sellVolUsd);
    sMk.tot.textContent = st.makers == null ? "–" : count(st.makers);
    sMk.a.textContent = st.buyers == null ? "–" : count(st.buyers);
    sMk.b.textContent = st.sellers == null ? "–" : count(st.sellers);
    setRatio(sMk.ratio, st.buyers, st.sellers);
    sMk.n.title = st.makers == null ? "Not counted: the indexer hasn't watched this whole window." : "";
  }

  let shownSig, factsKey, flagsKey;
  function paint() {
    const s = sym(), n = nameOf(coin);
    h1.textContent = s;
    h1.title = s;
    nm.textContent = n;
    nm.title = n;
    $(".ring", avBox)?.remove();
    if (onCurve(coin)) avBox.insertAdjacentHTML("beforeend", ring(coin.curvePct, 40, 2));
    venueEl.textContent = onCurve(coin) ? "pump.fun bonding curve" : "PumpSwap";
    document.title = `${s} ${price(coin.priceUsd)} · opendex`;

    // the phone price line shows the longest window with a price to compare; a young coin is compared with its first trade
    const w = [...WINS].reverse().find((x) => coin.change?.[x] != null);
    const [ch, cls] = pct(w ? coin.change[w] : null);
    pxB.textContent = price(coin.priceUsd) || "–";
    pxCh.className = cls;
    pxCh.textContent = ch ? `${ch} ${coin.createdAt && serverNow() - coin.createdAt < WIN_SEC[w] ? "since launch" : WIN_LABEL[w]}` : "";
    pxSol.textContent = priceSol(coin.priceSol);

    vUsd.textContent = dash(price(coin.priceUsd));
    vSol.textContent = dash(price(coin.priceSol, ""));
    vLiq.textContent = dash(usd(coin.liqUsd));
    vMc.textContent = dash(usd(coin.mcapUsd));
    paintStats();
    unitSeg.querySelector("[data-v=sol]").disabled = !solUsd();

    curveEl.hidden = !onCurve(coin);
    if (onCurve(coin)) {
      const p = coin.curvePct;
      curveEl.replaceChildren(el("div", { class: "curve" },
        el("span", { text: "Bonding curve" }), el("b", { text: p == null ? "–" : p.toFixed(1) + "%" }),
        el("div", { class: "track", role: "progressbar", "aria-label": "Bonding curve sold", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": p == null ? null : p.toFixed(1) },
          el("i", { style: `--p:${p ?? 0}%` })),
        coin.reservesSol != null ? el("small", { text: `${sol(coin.reservesSol)} SOL in the curve. At 100% the coin moves to a PumpSwap pool.` }) : null));
    }

    const fk = [coin.pool, coin.curve, coin.creator, coin.createdAt, coin.completedAt, coin.supply, coin.complete].join();
    if (fk !== factsKey) {
      factsKey = fk;
      const addr = (label, kind, id) => el("div", {}, el("dt", { text: label }),
        el("dd", {}, el("a", { class: "addr", href: solscan(kind, id), target: "_blank", rel: "noopener", title: id, text: short(id, 4) }), copyBtn(id, `Copy ${label.toLowerCase()} address`)));
      const row = (label, v) => el("div", {}, el("dt", { text: label }), el("dd", { text: v }));
      const venueAddr = onCurve(coin) ? coin.curve : coin.pool;
      facts.replaceChildren(...[
        venueAddr ? addr(onCurve(coin) ? "Bonding curve" : "Pool", "account", venueAddr) : null,
        addr("Mint", "token", mint),
        coin.creator ? addr("Creator", "account", coin.creator) : null,
        coin.createdAt ? row("Created", when(coin.createdAt)) : null,
        coin.completedAt ? row("Graduated", when(coin.completedAt)) : null,
        coin.supply ? row("Supply", amount(coin.supply / 10 ** (coin.decimals ?? 6))) : null].filter(Boolean));
    }

    const list = flags.filter((f) => f.id !== "noProfile"); // the claim line in the profile says it once
    const lk = JSON.stringify(list);
    if (lk !== flagsKey) {
      flagsKey = lk;
      const fk = list.filter((f) => (coin.suspect || []).includes(f.id));
      fakeEl.hidden = !fk.length;
      fakeEl.replaceChildren(...(fk.length ? [el("span", { html: icon("alert", 15) }), el("span", {}, el("b", { text: "Likely fake. " }), fk.map((f) => f.text).join(" "),
        fk.some((f) => f.copyOf) ? [" ", el("a", { href: "/t/" + fk.find((f) => f.copyOf).copyOf, text: "See that coin" }), " ·"] : null,
        " ", el("a", { href: "/rules#fakes", text: "How we tell" }))] : []));
      audit.replaceChildren(...(list.length
        ? list.map((f) => el("li", { class: f.level, html: icon(f.level === "warn" ? "alert" : "info", 15) }, el("span", { text: f.text },
          f.copyOf ? [" ", el("a", { class: "lnk", href: "/t/" + f.copyOf, text: "See that coin" })] : null)))
        : [el("li", { html: icon("check", 15) }, el("span", { text: "No flags raised." }))]));
    }

    if ((profile?.signature || null) !== shownSig) {
      shownSig = profile?.signature || null;
      profEl.replaceChildren(profile
        ? profileBlock(profile.fields, profile.bannerSha256 ? `/api/profile/${mint}/banner?v=${profile.bannerSha256.slice(0, 12)}` : null,
          el("button", { class: "signed", type: "button", onclick: () => verify(coin, profile), html: icon("badge", 15) + `Signed by the ${ROLE[profile.role] || "authority"}` }))
        : el("div", { class: "i-sec" }, el("p", { class: "claim" }, "Is this your coin?", el("a", { class: "lnk", href: `/list?mint=${mint}`, text: "Add its profile free" }))));
      // sample data serves banners from memory, not a URL
      const img = $(".i-banner", profEl);
      if (img) img.addEventListener("error", () => bannerFromApi(img, mint), { once: true });
    }
  }

  setTab(tab);
  paint();
  every(5000, async () => {
    try { ({ coin, profile, flags } = await api(`/api/coin/${mint}`)); } catch { return; } // keep the last good numbers
    paint();
  }, signal);
}

async function bannerFromApi(img, mint) {
  try { img.src = URL.createObjectURL(new Blob([await api(`/api/profile/${mint}/banner`)])); } catch { img.remove(); }
}

// ---------- "Signed by the creator": the signed text, and every check run again in this browser ----------
async function verify(coin, p) {
  const role = ROLE[p.role] || "authority";
  const items = [
    ["names", "The text names this coin and this signer."],
    ["fields", "The description and links hash to the fields line."],
    ["banner", p.bannerSha256 ? "The banner hashes to the banner line." : "No banner: the text says none."],
    ["sig", "The Ed25519 signature is valid for the signer's public key."],
    ["role", `The signer is this coin's ${role}.`],
  ].map(([k, text]) => [k, el("li", { class: "wait", html: icon("circle", 16) }, el("span", { text }))]);
  const kv = (v, what) => el("div", { class: "kv" }, el("code", { text: v }), copyBtn(v, "Copy " + what, "icon-btn", 15));
  const close = el("button", { class: "icon-btn", type: "button", "aria-label": "Close", html: icon("x", 18) });
  const dlg = el("dialog", { class: "dlg", "aria-labelledby": "vt" }, el("div", { class: "in", tabindex: "-1", autofocus: true },
    el("header", {}, el("h2", { id: "vt", text: `Signed by the ${role}` }), close),
    el("p", { text: `The coin's ${role} signed this exact text with their wallet. Only that wallet can make this signature, and anyone can check it.` }),
    el("pre", { text: p.message }),
    el("h3", { text: "Signer" }), kv(p.signer, "signer address"),
    el("h3", { text: "Signature, base64" }), kv(p.signature, "signature"),
    el("h3", { text: "Checked again in your browser just now" }),
    el("ul", { class: "checks" }, items.map(([, li]) => li)),
    el("p", { class: "fine" }, "Every profile is in ", el("a", { class: "lnk", href: "/api/profiles.json", target: "_blank", rel: "noopener", text: "/api/profiles.json" }),
      " with its text and signature. Hash the fields and the banner with SHA-256, rebuild the text, then check the signature against the signer's key with any Ed25519 library, for example ",
      el("code", { text: "nacl.sign.detached.verify(message, signature, publicKey)" }), ". ", el("a", { class: "lnk", href: "/rules#profiles", text: "How profiles work" }))));
  close.addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();

  const mark = (k, ok, text) => {
    const li = items.find(([x]) => x === k)[1];
    li.className = ok === true ? "ok" : ok === false ? "bad" : "wait";
    li.innerHTML = icon(ok === true ? "check" : ok === false ? "x" : "info", 16, 2);
    li.append(el("span", { text }));
  };
  const line = (name) => (p.message.split("\n").find((l) => l.startsWith(name + ": ")) || "").slice(name.length + 2);
  const named = line("mint") === coin.mint && line("signer") === p.signer;
  mark("names", named, named ? "The text names this coin and this signer." : "The text names a different coin or signer.");
  const fh = await fieldsHash(p.fields);
  mark("fields", fh === line("fields"), fh === line("fields") ? "The description and links hash to the fields line." : "The description or links don't match the signed text.");
  if (p.bannerSha256) {
    try {
      const h = await sha256Hex(await api(`/api/profile/${coin.mint}/banner`));
      const ok = h === p.bannerSha256 && h === line("banner");
      mark("banner", ok, ok ? "The banner hashes to the banner line." : "The banner doesn't match the signed text.");
    } catch { mark("banner", null, "Couldn't fetch the banner to check it."); }
  } else mark("banner", line("banner") === "none", line("banner") === "none" ? "No banner: the text says none." : "The text names a banner that isn't here.");
  let sigBytes = null;
  try { sigBytes = b64decode(p.signature); } catch { /* reported below */ }
  const good = sigBytes ? await ed25519Verify(p.signer, sigBytes, p.message) : false;
  mark("sig", good, good === null ? "This browser can't check Ed25519. Use the steps below." : good ? "The Ed25519 signature is valid for the signer's public key." : "The signature does not match this text and signer.");
  const auth = [coin.creator, coin.origCreator, coin.updateAuthority, coin.mintAuthority].filter(Boolean);
  mark("role", auth.includes(p.signer), auth.includes(p.signer) ? `The signer is this coin's ${role}.` : "The signer isn't one of this coin's authorities.");
}
