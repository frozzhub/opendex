// The candle chart on a coin page and in each Multichart cell: TradingView Lightweight Charts (vendored, Apache-2.0)
// fed from /api/candles. Candles arrive in USD; the SOL and market-cap views rescale the same candles, no refetch.
import { api, el, every } from "./common.js";

export const RES = ["1m", "5m", "15m", "1h"];
const RES_SEC = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600 };

let lib;
const loadLib = () => (lib ||= new Promise((ok, no) => {
  const s = el("script", { src: "/vendor/lightweight-charts.standalone.production.js" });
  s.onload = () => ok(window.LightweightCharts);
  s.onerror = () => { lib = null; s.remove(); no(new Error("The chart couldn't load.")); };
  document.head.append(s);
}));

/**
 * Draws candles for one coin into box and keeps them live.
 * view() returns { k, fmt, volK, volFmt }: k multiplies USD prices (1 for USD, 1/solUsd for SOL, supply for market cap).
 * legend, when given, shows the candle under the pointer (or the latest one).
 * Resolves to { setRes, rescale, setMarkers } once the library has loaded.
 */
export async function candleChart(box, { mint, res, signal, view, legend }) {
  const wait = (text) => el("p", { class: "wait", text });
  box.replaceChildren(wait("Loading the chart"));
  let L;
  try { L = await loadLib(); } catch (e) { box.replaceChildren(wait(e.message + " Reload the page to try again.")); return null; }
  if (signal.aborted) return null;
  box.replaceChildren();

  const css = getComputedStyle(document.documentElement);
  const up = css.getPropertyValue("--up").trim(), down = css.getPropertyValue("--down").trim();
  const local = (t, o) => new Date(t * 1000).toLocaleString([], o);
  const chart = L.createChart(box, {
    autoSize: true,
    layout: { background: { type: L.ColorType.Solid, color: "#0c0c0e" }, textColor: "#8f8e95", fontFamily: "Inter, system-ui, sans-serif", fontSize: 11, attributionLogo: true },
    grid: { vertLines: { color: "rgba(255,255,255,.035)" }, horzLines: { color: "rgba(255,255,255,.035)" } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.24 } },
    timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 4,
      tickMarkFormatter: (t, type) => (type < 3 ? local(t, { month: "short", day: "numeric" }) : local(t, { hour: "2-digit", minute: "2-digit" })) },
    crosshair: { vertLine: { color: "rgba(255,255,255,.22)", labelBackgroundColor: "#26262c" }, horzLine: { color: "rgba(255,255,255,.22)", labelBackgroundColor: "#26262c" } },
    localization: { timeFormatter: (t) => local(t, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) },
  });
  const v0 = view();
  const candles = chart.addSeries(L.CandlestickSeries, { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false,
    priceFormat: { type: "custom", minMove: 1e-14, formatter: (p) => view().fmt(p) } });
  const vol = chart.addSeries(L.HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "custom", minMove: 0.01, formatter: (p) => view().volFmt(p) }, lastValueVisible: false, priceLineVisible: false });
  chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 }, visible: false });
  const marks = L.createSeriesMarkers(candles, []);
  signal.addEventListener("abort", () => chart.remove());

  let raw = [], last = 0, gen = 0, k = v0.k, vk = v0.volK, trades = [];
  const bar = (c) => ({ time: c.t, open: c.o * k, high: c.h * k, low: c.l * k, close: c.c * k });
  const vbar = (c) => ({ time: c.t, value: c.v * vk, color: c.c >= c.o ? "rgba(34,197,94,.32)" : "rgba(242,88,88,.32)" });
  const note = wait("No trades in this coin since the indexer started.");

  function draw(fit) {
    candles.setData(raw.map(bar));
    vol.setData(raw.map(vbar));
    note.remove();
    if (!raw.length) box.append(note);
    // the last 120 candles; a young coin gets room for 60 so its few candles keep a normal width
    if (fit) chart.timeScale().setVisibleLogicalRange({ from: Math.max(raw.length - 120, Math.min(0, raw.length - 60)), to: raw.length + 3 });
    drawMarks();
    showLegend(null);
  }
  async function full() {
    const my = ++gen;
    let list;
    try { ({ candles: list } = await api(`/api/candles/${mint}?res=${res}`)); } catch { return; }
    if (my !== gen || signal.aborted) return;
    raw = list;
    last = list.length ? list.at(-1).t : 0;
    draw(true);
  }
  async function tick() {
    if (!last) return full();
    const my = gen;
    let list;
    try { ({ candles: list } = await api(`/api/candles/${mint}?res=${res}&from=${last}`)); } catch { return; }
    if (my !== gen || signal.aborted) return;
    for (const c of list) {
      if (c.t < last) continue;
      if (c.t === last) raw[raw.length - 1] = c; else raw.push(c);
      candles.update(bar(c));
      vol.update(vbar(c));
      last = c.t;
    }
    showLegend(null);
  }

  // trades as markers, one per candle and side: the creator's trades, and the maker picked in the trades table
  function drawMarks() {
    const s = RES_SEC[res], seen = new Map();
    for (const t of trades) {
      const time = Math.floor(t.t / s) * s, key = `${time}${t.side}${t.label}`;
      if (!seen.has(key)) seen.set(key, { time, position: t.side === "buy" ? "belowBar" : "aboveBar", color: t.side === "buy" ? up : down,
        shape: t.side === "buy" ? "arrowUp" : "arrowDown", text: t.label });
    }
    const have = new Set(raw.map((c) => c.t));
    marks.setMarkers([...seen.values()].filter((m) => have.has(m.time)).sort((a, b) => a.time - b.time));
  }

  function showLegend(p) {
    if (!legend) return;
    const c = p?.time ? raw.find((x) => x.t === p.time) : raw.at(-1);
    if (!c) return legend.replaceChildren();
    const { fmt, volFmt } = view();
    const cls = c.c >= c.o ? "up" : "down";
    legend.replaceChildren(...[["O", c.o], ["H", c.h], ["L", c.l], ["C", c.c]].flatMap(([n, v]) => [n + " ", el("b", { class: cls, text: fmt(v * k) }), "  "]),
      "Vol ", el("b", { text: volFmt(c.v * vk) }));
  }
  chart.subscribeCrosshairMove((p) => showLegend(p));

  await full();
  every(5000, tick, signal);
  return {
    setRes(r) { if (r === res) return; res = r; raw = []; last = 0; candles.setData([]); vol.setData([]); full(); },
    rescale() {
      const v = view();
      k = v.k; vk = v.volK;
      const range = chart.timeScale().getVisibleLogicalRange();
      draw(false);
      if (range) chart.timeScale().setVisibleLogicalRange(range);
      candles.priceScale().applyOptions({ autoScale: true });
    },
    setMarkers(list) { trades = list; drawMarks(); },
  };
}
