// index.html serves "/" (the screener), "/t/<mint>" (a coin) and anything unknown, through the Worker's single-page fallback.
import { $, el, initHeader, icon, isMint } from "./common.js";

initHeader();
const root = $("#app");
const path = location.pathname.replace(/\/+$/, "") || "/";
const coin = path.match(/^\/t\/([^/]+)$/);

if (path === "/" || path === "/index.html") import("./screener.js").then((m) => m.mount(root));
else if (coin && isMint(coin[1])) import("./coin.js").then((m) => m.mount(root, coin[1]));
else {
  document.title = "Not found · opendex";
  root.append(el("section", { class: "empty" },
    el("h1", { text: coin ? "That isn't a coin address." : "Nothing here." }),
    el("p", { text: coin ? "A Solana mint address is 32 to 44 letters and digits, like 9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump." : "This page doesn't exist. Every coin opendex has seen is on the screener." }),
    el("a", { class: "btn ghost", href: "/", html: icon("back", 16) + "Back to the screener" })));
}
