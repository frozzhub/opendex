// Free listing: paste a mint, connect the creator's wallet, write the profile, sign the canonical message, publish.
// The message and hashes match docs/API.md and src/profile.js exactly; the server checks everything again.
import { api, $, el, avatar, usd, age, short, isMint, symbolOf, nameOf, serverNow, icon, profileBlock, signedBy,
  FIELD_KEYS, fieldsHash, profileMessage, sha256Hex, b64encode, ed25519Verify } from "./common.js";
import { initShell } from "./shell.js";

initShell("list");

const SHARED = "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM"; // pump.fun's shared update authority: never a signer (src/rules.js)
const BANNER_MAX = 1024 * 1024; // src/profile.js
const HOSTS = { x: ["x.com", "twitter.com"], telegram: ["t.me"], discord: ["discord.gg", "discord.com"] };

const mintIn = $("#mint"), coinBox = $("#coinBox"), mintMsg = $("#mintMsg");
const walletsEl = $("#wallets"), meEl = $("#me"), walletMsg = $("#walletMsg");
const signBtn = $("#signBtn"), signWhy = $("#signWhy"), result = $("#result"), pv = $("#pv");
const state = { coin: null, authorities: [], holder: null, prefilled: null, wallet: null, provider: null, banner: null, bannerUrl: null, busy: false };

/** A status line under a step: a red alert for what blocks you, a check for what's fine, plain for progress. */
const say = (n, text, kind = "") => {
  n.className = "say " + kind;
  n.replaceChildren(...[kind && el("span", { class: "say-i", html: icon(kind === "bad" ? "alert" : "check", 15, 2) }), el("span", {}, ...[].concat(text))].filter(Boolean));
  n.hidden = !text;
};
const step = (id, on) => { $(id).classList.toggle("off", !on); $(id).inert = !on; };
const done = (id, on) => $(id).classList.toggle("done", on);
/** The role a wallet signs as, in the coin page's words. The server labels creator and original creator both "creator". */
const roleOf = (a, c = state.coin) => (a === c.creator || a === c.origCreator ? "creator" : a === c.updateAuthority ? "update authority" : "mint authority");
const isAuth = () => !!state.coin && !!state.wallet && state.authorities.includes(state.wallet);
// a wallet that isn't an authority may sign if it holds 0.1% of supply (server: src/rules.js mayEdit); holder = /api/signer's answer for this coin and wallet
const can = () => isAuth() || (!!state.holder?.canSign && state.holder.mint === state.coin?.mint && state.holder.wallet === state.wallet);

// ---------- 1. the coin ----------
let lookup = 0;
async function loadCoin() {
  const m = mintIn.value.trim();
  if (state.coin && state.coin.mint === m) return;
  const my = ++lookup;
  state.coin = null;
  coinBox.hidden = true;
  $("#preview").hidden = true;
  ["#s1", "#s2", "#s3", "#s4"].forEach((id) => done(id, false));
  step("#s2", false);
  step("#s3", false);
  say(result, "");
  refresh();
  if (!m) return say(mintMsg, "");
  if (!isMint(m)) return say(mintMsg, m.length < 32 ? "" : "That isn't a Solana address. A mint is 32 to 44 letters and digits.", "bad");
  say(mintMsg, "Looking it up…");
  let d;
  try { d = await api(`/api/coin/${m}`); } catch (e) {
    if (my !== lookup) return;
    return say(mintMsg, e.status === 404 ? "opendex hasn't seen this coin trade yet. Its page and profile open once it trades on pump.fun or PumpSwap." : e.message, "bad");
  }
  if (my !== lookup) return;
  say(mintMsg, "");
  const c = d.coin;
  state.coin = c;
  state.authorities = [...new Set([c.creator, c.origCreator, c.updateAuthority, c.mintAuthority].filter((a) => a && a !== SHARED))];
  const code = (a) => el("code", { title: a, text: short(a, 6) });
  const word = (a) => (a === c.origCreator && a !== c.creator ? "original creator" : roleOf(a, c));
  const sym = symbolOf(c), name = c.name?.trim() && c.name.trim().toLowerCase() !== sym.toLowerCase() ? c.name.trim() : "";
  coinBox.replaceChildren(...[
    el("div", { class: "found" }, avatar(c), el("div", {}, el("b", { text: sym + (name ? " · " + name : "") }),
      el("small", { text: [c.mcapUsd ? usd(c.mcapUsd) + " market cap" : "", c.createdAt ? "created " + age(serverNow() - c.createdAt) + " ago" : ""].filter(Boolean).join(" · ") }))),
    !state.authorities.length
      ? el("p", { class: "signers", text: "No wallet can sign for this coin yet: opendex doesn't know its creator." })
      : state.authorities.length === 1 && word(state.authorities[0]) === "creator"
        ? el("p", { class: "signers" }, "The creator can sign, ", code(state.authorities[0]), ", or any wallet holding 0.1% of the supply.")
        : el("p", { class: "signers" }, "These wallets can sign: ", state.authorities.flatMap((a, i) => [i ? ", " : "", word(a) + " ", code(a)]), ", or any wallet holding 0.1% of the supply."),
    d.profile ? el("p", { class: "signers muted", text: `It has a profile, signed ${age(serverNow() - d.profile.issued)} ago and filled in below. Signing again replaces it.` }) : null].filter(Boolean));
  coinBox.hidden = false;
  $("#preview").hidden = false;
  done("#s1", true);
  step("#s2", true);
  step("#s3", true);
  if (d.profile) await prefill(d.profile);
  else if (state.prefilled) clearFields(); // don't carry another coin's profile over
  checkWallet();
  refresh();
}
mintIn.addEventListener("input", () => {
  clearTimeout(mintIn.t);
  mintIn.t = setTimeout(loadCoin, isMint(mintIn.value.trim()) ? 0 : 300);
});

async function prefill(p) {
  for (const k of FIELD_KEYS) $("#" + k).value = p.fields[k] || "";
  state.prefilled = p.mint;
  setBanner(null);
  if (!p.bannerSha256) return;
  try { setBanner(await api(`/api/profile/${p.mint}/banner`), "Current banner"); }
  catch { $("#h-banner").textContent = "Couldn't load the current banner. Signing without one removes it, so upload it again to keep it."; }
}
function clearFields() {
  for (const k of FIELD_KEYS) $("#" + k).value = "";
  state.prefilled = null;
  setBanner(null);
}

// ---------- 2. the wallet ----------
function providers() {
  const out = [];
  const add = (name, p) => { if (p && !out.some((o) => o.p === p || o.name === name)) out.push({ name, p }); };
  if (window.phantom?.solana?.isPhantom) add("Phantom", window.phantom.solana);
  if (window.solflare?.isSolflare) add("Solflare", window.solflare);
  if (window.solana) add(window.solana.isPhantom ? "Phantom" : window.solana.isSolflare ? "Solflare" : "Solana wallet", window.solana);
  return out;
}

function drawWallets() {
  walletsEl.hidden = !!state.wallet;
  if (state.wallet) return;
  const list = providers();
  if (list.length) {
    walletsEl.replaceChildren(...list.map(({ name, p }) => el("button", { class: "btn ghost", type: "button", onclick: () => connect(name, p) }, "Connect " + name)));
    return;
  }
  const here = encodeURIComponent(location.href), ref = encodeURIComponent(location.origin);
  walletsEl.replaceChildren(el("p", { class: "signers", style: "margin:0" }, "No Solana wallet in this browser. On a phone, open this page in your wallet's own browser: ",
    el("a", { class: "lnk", href: `https://phantom.app/ul/browse/${here}?ref=${ref}`, text: "Phantom" }), " or ",
    el("a", { class: "lnk", href: `https://solflare.com/ul/v1/browse/${here}?ref=${ref}`, text: "Solflare" }),
    ". On a computer, install one and reload this page."));
}

const hooked = new WeakSet();
const addr = (pk) => (pk ? (pk.toBase58 ? pk.toBase58() : String(pk)) : null);
async function connect(name, p) {
  say(walletMsg, `Approve the connection in ${name}…`);
  try {
    const r = await p.connect();
    state.wallet = addr(r?.publicKey || p.publicKey);
    if (!state.wallet) throw new Error("The wallet didn't share an address.");
    state.provider = p;
    if (!hooked.has(p)) {
      hooked.add(p);
      p.on?.("accountChanged", (next) => {
        if (state.provider !== p) return;
        if (!next) return disconnect();
        state.wallet = addr(next);
        checkWallet();
        refresh();
      });
    }
  } catch (e) {
    state.wallet = null;
    say(walletMsg, rejected(e) ? "You closed the request in your wallet. Nothing was shared." : `Couldn't connect: ${e.message || e}`, "bad");
    return;
  }
  checkWallet();
  refresh();
}

function disconnect() {
  try { state.provider?.disconnect?.()?.catch?.(() => {}); } catch { /* already gone */ }
  state.wallet = state.provider = null;
  meEl.hidden = true;
  done("#s2", false);
  say(walletMsg, "");
  drawWallets();
  refresh();
}

let holderAsk = 0;
async function checkWallet() {
  drawWallets();
  if (!state.wallet) return;
  meEl.replaceChildren(el("span", {}, "Connected ", el("code", { title: state.wallet, text: short(state.wallet, 6) })),
    el("button", { class: "btn ghost sm", type: "button", onclick: disconnect, text: "Disconnect" }));
  meEl.hidden = false;
  if (!state.coin) return say(walletMsg, "");
  done("#s2", isAuth());
  if (isAuth()) return say(walletMsg, `This wallet is the coin's ${roleOf(state.wallet)}, so it can sign.`, "ok");
  // not an authority: ask how much of the coin it holds
  const c = state.coin, w = state.wallet, my = ++holderAsk;
  say(walletMsg, `Checking this wallet's ${symbolOf(c)} balance…`);
  let h;
  try { h = await api(`/api/signer/${c.mint}?wallet=${w}`); } catch (e) {
    if (my === holderAsk) say(walletMsg, e.message || "Couldn't read this wallet's balance. Try again in a minute.", "bad");
    return;
  }
  if (my !== holderAsk || state.coin !== c || state.wallet !== w) return;
  state.holder = { ...h, mint: c.mint, wallet: w };
  done("#s2", can());
  refresh();
  const held = `This wallet holds ${h.holdingPct}% of ${symbolOf(c)}'s supply`;
  if (h.canSign) return say(walletMsg, held + ", so it can sign as a holder.", "ok");
  say(walletMsg, [held + `. Holders need ${h.needPct}% to sign`, state.authorities.length ? ", or switch to the creator's wallet, " : ".",
    state.authorities.length ? el("code", { text: short(state.authorities[0], 6) }) : "", state.authorities.length ? "." : ""], "bad");
}

// ---------- 3. the fields ----------
/** Make what people paste into what the server takes: https links on the exact hosts it checks. */
function normalize(k, v) {
  v = v.trim();
  if (k === "description") return v.replace(/\t/g, " ");
  if (!v) return v;
  if (k === "x" && /^@?\w{1,15}$/.test(v)) return "https://x.com/" + v.replace("@", "");
  if (k === "telegram" && /^@\w{3,}$/.test(v)) return "https://t.me/" + v.slice(1);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = "https://" + v;
  v = v.replace(/^http:\/\//i, "https://");
  if (k !== "website") v = v.replace(/^https:\/\/www\./i, "https://");
  return v;
}
/** The same checks as validateFields in src/profile.js, worded for people. */
function problem(k, v) {
  if (k === "description") {
    if ([...v].length > 500) return "500 characters at most.";
    if (/<[A-Za-z]/.test(v)) return "Plain text only: no HTML tags.";
    if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(v)) return "Remove the tabs and other control characters.";
    return "";
  }
  if (!v) return "";
  let u;
  try { u = new URL(v); } catch { return "That isn't a link."; }
  if (u.protocol !== "https:") return "Use an https link.";
  if (u.username || u.password) return "Leave out the username and password.";
  if (v.length > 200) return "200 characters at most.";
  if (HOSTS[k] && !HOSTS[k].includes(u.hostname.toLowerCase())) return `Use a link on ${HOSTS[k].join(" or ")}.`;
  return "";
}
const fields = () => Object.fromEntries(FIELD_KEYS.map((k) => [k, $("#" + k).value.trim()])); // the server trims too, before hashing
function validate(show) {
  let ok = true;
  for (const k of FIELD_KEYS) {
    const n = $("#" + k), err = problem(k, n.value.trim()), hint = $("#h-" + k);
    if (err) ok = false;
    if (show || !err) { hint.textContent = err; hint.classList.toggle("bad", !!err); n.setAttribute("aria-invalid", String(!!err)); }
  }
  const d = [...$("#description").value.trim()].length;
  $("#count").textContent = `${d} / 500`;
  $("#count").style.color = d > 500 ? "var(--down)" : "";
  return ok;
}
for (const k of FIELD_KEYS) {
  const n = $("#" + k);
  n.addEventListener("input", () => { validate(false); refresh(); });
  n.addEventListener("blur", () => { n.value = normalize(k, n.value); validate(true); refresh(); });
}

// banner: checked by its bytes, the way validateBanner in src/profile.js checks them
function kind(b) {
  const at = (o, s) => [...s].every((c, i) => b[o + i] === c.charCodeAt(0));
  if (b[0] === 0x89 && at(1, "PNG") && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  return null;
}
function setBanner(bytes, label) {
  const hint = $("#h-banner");
  hint.textContent = "";
  hint.classList.remove("bad");
  const refuse = (t) => { hint.textContent = t; hint.classList.add("bad"); };
  if (bytes && !bytes.length) return refuse("That file is empty.");
  if (bytes && bytes.length > BANNER_MAX) return refuse(`That file is ${(bytes.length / 1048576).toFixed(1)} MB. The banner must be 1 MB or less.`);
  const type = bytes && kind(bytes);
  if (bytes && !type) return refuse("That isn't a PNG, JPEG or WebP image.");
  if (state.bannerUrl) URL.revokeObjectURL(state.bannerUrl);
  state.banner = bytes || null;
  state.bannerUrl = bytes ? URL.createObjectURL(new Blob([bytes], { type })) : null;
  const thumb = $("#bannerThumb");
  thumb.hidden = !bytes;
  if (bytes) thumb.src = state.bannerUrl;
  $("#bannerInfo").replaceChildren(el("b", { text: bytes ? label : "No banner" }),
    bytes ? `${type.split("/")[1].toUpperCase()}, ${Math.max(1, Math.round(bytes.length / 1024))} KB` : "PNG, JPEG or WebP, 1 MB at most. 3:1 fits best, like 1500 × 500.");
  $("#bannerRemove").hidden = !bytes;
  refresh();
}
async function takeFile(f) {
  if (f) setBanner(new Uint8Array(await f.arrayBuffer()), f.name);
}
$("#bannerFile").addEventListener("change", (e) => { takeFile(e.target.files[0]); e.target.value = ""; });
$("#bannerRemove").addEventListener("click", () => setBanner(null));
const drop = $("#drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); takeFile(e.dataTransfer.files[0]); });

// ---------- the live preview and the sign button ----------
function refresh() {
  const c = state.coin;
  if (c) {
    const sym = symbolOf(c), role = isAuth() ? `Signed by the ${roleOf(state.wallet)}` : signedBy(can() ? "holder" : "creator");
    pv.replaceChildren(...[
      el("div", { class: "pv-head" }, avatar(c), el("b", { text: sym }), nameOf(c) ? el("span", { text: nameOf(c) }) : null),
      state.bannerUrl ? null : el("div", { class: "ghost-b", text: "Banner, 3:1" }),
      profileBlock(fields(), state.bannerUrl, el("span", { class: "signed", html: icon("badge", 15) + role }))].filter(Boolean));
  }
  const valid = validate(false);
  const why = state.busy ? "" : !c ? "Paste a coin address first." : !state.wallet ? "Connect your wallet first." : !can() ? "This wallet can't sign for this coin." : !valid ? "Fix the fields marked above." : "";
  signBtn.disabled = !!why || state.busy;
  signWhy.textContent = why;
  step("#s4", !!c && !!state.wallet);
}

// ---------- 4. sign and publish ----------
const rejected = (e) => e?.code === 4001 || /reject|cancel|denied|declin/i.test(e?.message || "");
const mine = (text) => Object.assign(new Error(text), { local: true });
function explain(e) {
  const m = e.message || "";
  if (e.status === 403 && /authority/.test(m)) return "opendex refused it: this wallet isn't the creator and holds under 0.1% of the supply right now.";
  if (e.status === 403 && /stale|replayed|future/.test(m)) return "opendex refused it: the signature is more than 10 minutes old, already used, or dated ahead of its clock. Sign again.";
  if (/signature does not match/.test(m)) return "opendex refused it: the signature doesn't match what was sent. Sign again, and don't switch accounts while signing.";
  return m ? "Not published. " + m.charAt(0).toUpperCase() + m.slice(1) + (/[.!?]$/.test(m) ? "" : ".") : "Not published. Try again.";
}

signBtn.addEventListener("click", async () => {
  if (signBtn.disabled) return;
  if (!validate(true)) return refresh();
  const c = state.coin, signer = state.wallet, p = state.provider;
  state.busy = true;
  signBtn.disabled = true;
  say(result, "");
  try {
    if (typeof p.signMessage !== "function") throw mine("This wallet can't sign messages. Use Phantom or Solflare.");
    const f = fields();
    const issued = serverNow();
    const message = profileMessage({ mint: c.mint, signer, issued, fieldsHash: await fieldsHash(f), bannerHash: state.banner ? await sha256Hex(state.banner) : null });
    signBtn.textContent = "Waiting for your wallet…";
    const out = await p.signMessage(new TextEncoder().encode(message), "utf8");
    const sig = new Uint8Array(out?.signature || out || []);
    if (sig.length !== 64) throw mine("The wallet returned something that isn't a signature. Nothing was sent.");
    // catches a wallet that switched accounts mid-request, before the server has to
    if ((await ed25519Verify(signer, sig, message)) === false) throw mine(`That signature isn't from ${short(signer)}. If you switched accounts in your wallet, reconnect and sign again.`);
    signBtn.textContent = "Publishing…";
    const body = { mint: c.mint, signer, issued, fields: f, signature: b64encode(sig) };
    if (state.banner) body.banner = b64encode(state.banner);
    const saved = await api("/api/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    state.prefilled = c.mint;
    done("#s3", true);
    done("#s4", true);
    result.className = "";
    result.hidden = false;
    result.replaceChildren(el("div", { class: "done-box" },
      el("h2", { html: icon("check", 20, 2) + "Published." }),
      el("p", { style: "margin:0" }, `It's on the coin page now, marked "${signedBy(saved.role)}", and in the open data with its signature. `,
        el("a", { href: `/t/${c.mint}`, text: "Open the coin page" })),
      el("pre", { class: "code", text: saved.message || message })));
  } catch (e) {
    say(result, rejected(e) ? "You cancelled in your wallet. Nothing was sent." : e.local ? e.message : explain(e), "bad");
  } finally {
    state.busy = false;
    signBtn.textContent = "Sign and publish";
    refresh();
  }
});

// ---------- start ----------
step("#s2", false);
step("#s3", false);
drawWallets();
addEventListener("load", () => { if (!state.wallet) drawWallets(); }); // some wallets inject after the page loads
const pre = new URLSearchParams(location.search).get("mint");
if (pre) { mintIn.value = pre.trim(); loadCoin(); }
refresh();
