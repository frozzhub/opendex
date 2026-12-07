// A coin: chart and trades on the left, the profile, buy links, stats and flags on the right. Stacks on phones.
import { api, $, el, avatar, price, priceSol, usd, count, pct, age, amount, sol, every, icon, copy, short, symbolOf, serverNow, WINS, WIN_LABEL,
  profileBlock, ROLE, fieldsHash, sha256Hex, b64decode, ed25519Verify } from "./common.js";

const RES = ["1m", "5m", "15m", "1h"];
const WIN_SEC = { m5: 300, h1: 3600, h6: 21600, h24: 86400 };
const solscan = (kind, id) => `https://solscan.io/${kind}/${id}`;

export async function mount(root, mint) {
  document.title = "Coin · opendex";
  root.innerHTML = `<div class="coin" aria-busy="true"><div class="c-head"><span class="av fb" style="--h:0"></span><div class="c-title"><h1>&nbsp;</h1></div></div><section class="chart-box"><div id="chart"></div></section></div>`;
  let data;
  try {
    data = await api(`/api/coin/${mint}`);
  } catch (e) {
    return e.status === 404 ? notSeen(root, mint) : failed(root, mint, e);
  }
  draw(root, mint, data);
}

function notSeen(root, mint) {
  document.title = "Not seen yet · opendex";
  root.replaceChildren(el("section", { class: "empty" },
    el("h1", { text: "opendex hasn't seen this coin trade yet." }),
    el("p", { text: `Every pump.fun and PumpSwap coin is listed automatically from its first trade. ${short(mint, 6)} hasn't traded since the indexer started, or it trades somewhere opendex doesn't read yet. This page opens by itself when it does.` }),
    el("div", { class: "buy", style: "max-width:420px" },
      el("a", { class: "btn ghost", href: "/", html: icon("back", 16) + "Screener" }),
      el("a", { class: "btn ghost", href: `https://pump.fun/coin/${mint}`, target: "_blank", rel: "noopener", html: "pump.fun" + icon("ext", 14) }))));
  const t = setInterval(async () => {
    try { const d = await api(`/api/coin/${mint}`); clearInterval(t); draw(root, mint, d); } catch { /* still not seen */ }
  }, 5000);
}

function failed(root, mint, e) {
  root.replaceChildren(el("section", { class: "empty" },
    el("h1", { text: "Couldn't load this coin." }),
    el("p", { text: `${e.message} Trying again every 5 seconds.` })));
  setTimeout(() => mount(root, mint), 5000);
}

function draw(root, mint, first) {
  let { coin, profile, flags } = first;
  let win = "h24", res = "1m";
  const sym = symbolOf(coin);

  // ---------- skeleton of the page ----------
  const head = el("header", { class: "c-head" });
  const chartEl = el("div", { id: "chart" }, el("p", { class: "wait", text: "Loading the chart" }));
  const resSeg = el("div", { class: "seg sm", role: "group", "aria-label": "Candle size" },
    RES.map((r) => el("button", { type: "button", "data-res": r, "aria-pressed": String(r === res), text: r })));
  const chartBox = el("section", { class: "chart-box", "aria-label": "Price chart" },
    el("div", { class: "bar" }, resSeg, el("span", { class: "muted", style: "font-size:12px", text: "USD · from on-chain trades" })),
    chartEl,
    el("p", { class: "attrib" }, "Charts by ", el("a", { href: "https://www.tradingview.com/", target: "_blank", rel: "noopener", text: "TradingView Lightweight Charts™" }), ", © 2025 TradingView, Inc."));
  const profEl = el("div");
  const buy = el("div", { class: "buy" },
    onCurve(coin) ? el("a", { class: "btn", href: `https://pump.fun/coin/${mint}`, target: "_blank", rel: "noopener", html: "Buy on pump.fun" + icon("ext", 15, 2) }) : null,
    el("a", { class: onCurve(coin) ? "btn ghost" : "btn", href: `https://jup.ag/swap/SOL-${mint}`, target: "_blank", rel: "noopener", html: "Swap on Jupiter" + icon("ext", 15) }));
  const stats = el("dl", { class: "stats" });
  const winsEl = el("div", { class: "wins", role: "group", "aria-label": "Time window" });
  const flow = el("div", { class: "flow" });
  const facts = el("div", { class: "facts" });
  const flagsEl = el("ul", { class: "flags", "aria-label": "Risk flags" });
  const side = el("aside", { class: "side" }, profEl, buy, el("section", { "aria-label": "Stats" }, stats), el("section", { "aria-label": "Activity" }, winsEl, flow), facts, flagsEl);
  const tradesEl = el("ol", { class: "trades" });
  const tradesBox = el("section", { class: "trades-box", "aria-label": "Recent trades" },
    el("div", { class: "bar" }, el("h2", { text: "Recent trades" }), el("span", { class: "muted", style: "font-size:12px", text: "since the indexer started" })),
    el("div", { class: "tr-h", "aria-hidden": "true" }, ["Age", "Type", "USD", "SOL", sym, "Price", "Maker"].map((t) => el("span", { text: t }))),
    tradesEl);
  root.replaceChildren(el("div", { class: "coin" }, head, chartBox, side, tradesBox));

  // ---------- header, stats, flags ----------
  let shownProfile, av = avatar(coin), avFor = coin.image;
  function paint() {
    const [ch, cls] = pct(coin.change?.[biggest()]);
    if (coin.image !== avFor) { av = avatar(coin); avFor = coin.image; }
    head.replaceChildren(...[av,
      el("div", { class: "c-title" },
        el("h1", {}, sym, coin.name?.trim() && coin.name.trim().toLowerCase() !== sym.toLowerCase() ? el("span", { text: coin.name.trim() }) : null),
        el("div", { class: "c-meta" },
          el("button", { class: "ca", type: "button", title: "Copy the contract address", "aria-label": `Copy contract address ${mint}`, onclick: () => copy(mint, "Address copied"), html: icon("copy", 13) }, short(mint, 4)),
          el("span", { text: onCurve(coin) ? "pump.fun bonding curve" : "PumpSwap" }),
          coin.createdAt ? el("span", { text: age(serverNow() - coin.createdAt) + " old" }) : null)),
      coin.priceUsd != null ? el("div", { class: "hprice" }, el("b", { text: price(coin.priceUsd) }),
        ch ? el("span", { class: cls }, ch, el("small", { text: winLabel(biggest()) })) : null) : null].filter(Boolean));
    document.title = `${sym} ${price(coin.priceUsd)} · opendex`;

    const row = (dt, dd) => el("div", {}, el("dt", { text: dt }), el("dd", { text: dd || "–" }));
    stats.replaceChildren(row("Price", price(coin.priceUsd)), row("Price in SOL", priceSol(coin.priceSol)), row("Market cap", usd(coin.mcapUsd)), row("Liquidity", usd(coin.liqUsd)),
      row("Supply", coin.supply ? amount(coin.supply / 10 ** (coin.decimals ?? 6)) : ""), row("Created", coin.createdAt ? age(serverNow() - coin.createdAt) + " ago" : ""));

    winsEl.replaceChildren(...WINS.map((w) => {
      const [t, c] = pct(coin.change?.[w]);
      return el("button", { type: "button", "aria-pressed": String(w === win), onclick: () => { win = w; paint(); } },
        el("small", { text: WIN_LABEL[w] }), el("b", { class: c, text: t || "–" }));
    }));
    const tx = coin.txns?.[win] || { buys: 0, sells: 0 }, n = tx.buys + tx.sells;
    flow.replaceChildren(...[
      el("p", {}, "Txns", el("b", { text: count(n) })),
      n ? el("div", { class: "ratio", role: "img", "aria-label": `${tx.buys} buys and ${tx.sells} sells` }, el("i", { style: `flex-grow:${tx.buys}` }), el("i", { style: `flex-grow:${tx.sells}` })) : null,
      el("p", {}, "Buys", el("b", { text: count(tx.buys) })),
      el("p", {}, "Sells", el("b", { text: count(tx.sells) })),
      el("p", {}, "Volume", el("b", { text: usd(coin.vol?.[win]) || "$0" }))].filter(Boolean));

    const link = (label, kind, id) => el("p", {}, label, el("a", { href: solscan(kind, id), target: "_blank", rel: "noopener", html: icon("ext", 12) }, short(id)));
    facts.replaceChildren(...[
      coin.pool ? link("PumpSwap pool", "account", coin.pool) : coin.curve ? link("Bonding curve", "account", coin.curve) : null,
      coin.creator ? link("Creator", "account", coin.creator) : null,
      link("Mint", "token", mint)].filter(Boolean));

    // "no profile" is said once, by the claim link above
    flagsEl.replaceChildren(...flags.filter((f) => f.id !== "noProfile").map((f) =>
      el("li", { class: f.level, html: icon(f.level === "warn" ? "alert" : "info", 15) }, el("span", { text: f.text }))));
    flagsEl.hidden = !flagsEl.children.length;

    if (shownProfile !== (profile?.signature || null)) {
      shownProfile = profile?.signature || null;
      profEl.replaceChildren(profile
        ? profileBlock(profile.fields, profile.bannerSha256 ? `/api/profile/${mint}/banner?v=${profile.bannerSha256.slice(0, 12)}` : null,
          el("button", { class: "signed", type: "button", onclick: () => verify(coin, profile), html: `Signed by ${ROLE[profile.role] || "an authority"}${icon("badge", 15)}` }))
        : el("p", { class: "claim" }, "Is this your coin? ", el("a", { class: "lnk", href: `/list?mint=${mint}`, text: "Add its profile free" })));
      // sample data serves banners from memory, not a URL
      const img = $(".banner", profEl);
      if (img) img.addEventListener("error", () => bannerFromApi(img, mint), { once: true });
    }
  }
  // the head shows the longest window with a price to compare to; a coin younger than that window is compared with its first trade
  const biggest = () => [...WINS].reverse().find((w) => coin.change?.[w] != null) || "h24";
  const winLabel = (w) => (coin.createdAt && serverNow() - coin.createdAt < WIN_SEC[w] ? "since launch" : WIN_LABEL[w]);
  paint();

  every(5000, async () => {
    try { ({ coin, profile, flags } = await api(`/api/coin/${mint}`)); paint(); } catch { /* keep the last good numbers */ }
  });

  // ---------- trades ----------
  const seen = new Map();
  every(3000, async () => {
    let list;
    try { ({ trades: list } = await api(`/api/trades/${mint}`)); } catch { return; }
    tradesBox.hidden = !list.length;
    const now = serverNow(), fresh = seen.size > 0;
    const nodes = list.map((t) => {
      let n = seen.get(t.sig);
      if (!n) {
        const usdV = t.tokens * t.priceUsd;
        n = el("a", { class: "tr", href: solscan("tx", t.sig), target: "_blank", rel: "noopener", "aria-label": `${t.side} of ${usd(usdV)} by ${short(t.user)}` },
          el("span", { class: "muted" }), el("span", { class: t.side === "buy" ? "up" : "down", text: t.side === "buy" ? "Buy" : "Sell" }),
          el("span", {}, el("b", { text: usd(usdV) })), el("span", { text: sol(t.sol) }), el("span", { text: amount(t.tokens) }),
          el("span", { text: price(t.priceUsd) }), el("span", { class: "who", text: short(t.user) }));
        n.dataset.t = t.t;
        if (fresh && !matchMedia("(prefers-reduced-motion: reduce)").matches) n.animate([{ backgroundColor: "rgba(255,255,255,.06)" }, { backgroundColor: "rgba(255,255,255,0)" }], { duration: 1400, easing: "ease-out" });
        seen.set(t.sig, n);
      }
      n.firstChild.textContent = age(now - t.t);
      return n;
    });
    const keep = new Set(list.map((t) => t.sig));
    for (const k of seen.keys()) if (!keep.has(k)) seen.delete(k);
    tradesEl.replaceChildren(...nodes.map((n) => (n.parentElement?.tagName === "LI" ? n.parentElement : el("li", {}, n))));
  });

  // ---------- chart ----------
  chart(chartEl, mint, () => res, (fn) => resSeg.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || b.dataset.res === res) return;
    res = b.dataset.res;
    resSeg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    fn();
  }));
}

async function bannerFromApi(img, mint) {
  try { img.src = URL.createObjectURL(new Blob([await api(`/api/profile/${mint}/banner`)])); } catch { img.remove(); }
}

// ---------- the candle chart (TradingView Lightweight Charts, vendored) ----------
let lib;
const loadLib = () => (lib ||= new Promise((ok, no) => {
  const s = el("script", { src: "/vendor/lightweight-charts.standalone.production.js" });
  s.onload = () => ok(window.LightweightCharts);
  s.onerror = no;
  document.head.append(s);
}));

async function chart(box, mint, getRes, onRes) {
  let L;
  try { L = await loadLib(); } catch { box.replaceChildren(el("p", { class: "wait", text: "The chart couldn't load. Reload the page to try again." })); return; }
  const css = getComputedStyle(document.documentElement);
  const up = css.getPropertyValue("--up").trim(), down = css.getPropertyValue("--down").trim();
  box.replaceChildren();
  const local = (t, o) => new Date(t * 1000).toLocaleString([], o);
  const c = L.createChart(box, {
    autoSize: true,
    layout: { background: { type: L.ColorType.Solid, color: "#0c0c0e" }, textColor: "#8f8e95", fontFamily: "Inter Tight, system-ui, sans-serif", fontSize: 11, attributionLogo: true },
    grid: { vertLines: { color: "rgba(255,255,255,.035)" }, horzLines: { color: "rgba(255,255,255,.035)" } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.24 } },
    timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 4,
      tickMarkFormatter: (t, type) => (type < 3 ? local(t, { month: "short", day: "numeric" }) : local(t, { hour: "2-digit", minute: "2-digit" })) },
    crosshair: { vertLine: { color: "rgba(255,255,255,.22)", labelBackgroundColor: "#26262c" }, horzLine: { color: "rgba(255,255,255,.22)", labelBackgroundColor: "#26262c" } },
    localization: { timeFormatter: (t) => local(t, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) },
  });
  const candles = c.addSeries(L.CandlestickSeries, { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false,
    priceFormat: { type: "custom", minMove: 1e-12, formatter: (p) => price(p, "") } });
  const vol = c.addSeries(L.HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "custom", minMove: 0.01, formatter: usd }, lastValueVisible: false, priceLineVisible: false });
  c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 }, visible: false });
  const bar = (k) => ({ time: k.t, open: k.o, high: k.h, low: k.l, close: k.c });
  const vbar = (k) => ({ time: k.t, value: k.v, color: k.c >= k.o ? "rgba(60,207,142,.32)" : "rgba(242,107,95,.32)" });
  let last = 0, gen = 0;
  const note = el("p", { class: "wait", text: "No trades in this coin since the indexer started." });

  async function full() {
    const my = ++gen;
    let list;
    try { ({ candles: list } = await api(`/api/candles/${mint}?res=${getRes()}`)); } catch { return; }
    if (my !== gen) return;
    candles.setData(list.map(bar));
    vol.setData(list.map(vbar));
    last = list.length ? list[list.length - 1].t : 0;
    note.remove();
    if (!list.length) box.append(note);
    c.timeScale().setVisibleLogicalRange({ from: Math.max(0, list.length - 120), to: list.length + 3 });
  }
  async function tick() {
    if (!last) return full();
    const my = gen;
    let list;
    try { ({ candles: list } = await api(`/api/candles/${mint}?res=${getRes()}&from=${last}`)); } catch { return; }
    if (my !== gen) return;
    for (const k of list) if (k.t >= last) { candles.update(bar(k)); vol.update(vbar(k)); last = k.t; }
  }
  onRes(full);
  await full();
  every(5000, tick);
}

// ---------- "Signed by creator ✓": the signed text, and every check run again in this browser ----------
async function verify(coin, p) {
  const role = ROLE[p.role] || "authority";
  const items = [
    ["names", "The text names this coin and this signer."],
    ["fields", "The description and links hash to the fields line."],
    ["banner", p.bannerSha256 ? "The banner hashes to the banner line." : "No banner: the text says none."],
    ["sig", "The Ed25519 signature is valid for the signer's public key."],
    ["role", `The signer is this coin's ${role}.`],
  ].map(([k, text]) => [k, el("li", { class: "wait", html: icon("circle", 16) }, el("span", { text }))]);
  const kv = (v, what) => el("div", { class: "kv" }, el("code", { text: v }),
    el("button", { class: "btn ghost sm sq", type: "button", "aria-label": "Copy " + what, onclick: () => copy(v, what[0].toUpperCase() + what.slice(1) + " copied"), html: icon("copy", 15) }));
  const close = el("button", { class: "btn ghost sm sq", type: "button", "aria-label": "Close", html: icon("x", 16) });
  const dlg = el("dialog", { class: "dlg", "aria-labelledby": "vt" }, el("div", { class: "in", tabindex: "-1", autofocus: true },
    el("header", {}, el("h2", { id: "vt", text: `Signed by the ${role}` }), close),
    el("p", { text: `The coin's ${role} signed this exact text with their wallet. Only that wallet can make this signature, and anyone can check it.` }),
    el("pre", { text: p.message }),
    el("h3", { text: "Signer" }), kv(p.signer, "signer address"),
    el("h3", { text: "Signature, base64" }), kv(p.signature, "signature"),
    el("h3", { text: "Checked again in your browser just now" }),
    el("ul", { class: "checks" }, items.map(([, li]) => li)),
    el("p", { class: "fine" }, "Verify it yourself: every profile is in ", el("a", { class: "lnk", href: "/api/profiles.json", target: "_blank", rel: "noopener", text: "/api/profiles.json" }),
      " with its text and signature. Hash the fields and the banner with SHA-256, rebuild the text, then check the signature against the signer's key with any Ed25519 library, for example ",
      el("code", { class: "mono", text: "nacl.sign.detached.verify(message, signature, publicKey)" }), ". ", el("a", { class: "lnk", href: "/rules#profiles", text: "How profiles work" }))));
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
  mark("names", line("mint") === coin.mint && line("signer") === p.signer, line("mint") === coin.mint && line("signer") === p.signer ? "The text names this coin and this signer." : "The text names a different coin or signer.");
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

// Trading on its pump.fun curve (the indexer saw it there and it hasn't graduated); otherwise its PumpSwap pool.
function onCurve(c) { return c.source === "pump" && !c.complete; }
