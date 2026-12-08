# opendex API (v1)

Everything is JSON, read-only except `POST /api/profile`. No keys. Prices are in USD unless the name ends in `Sol`. Amounts in SOL are plain numbers (not lamports) in responses. Times are unix seconds.

## Coin summary (used in lists)
```json
{
  "mint": "B2Un…pump", "name": "the cock", "symbol": "cock", "image": "https://…" ,
  "source": "pump" | "pumpswap", "complete": false, "createdAt": 1796623055,
  "priceUsd": 0.0000123, "priceSol": 0.0000000912, "mcapUsd": 12300, "liqUsd": 4100,
  "change": { "m5": 1.2, "h1": -4.0, "h6": null, "h24": null },
  "vol":    { "m5": 120.5, "h1": 3400, "h6": 3400, "h24": 3400 },
  "txns":   { "m5": { "buys": 3, "sells": 1 }, "h1": { "buys": 40, "sells": 22 }, "h6": {…}, "h24": {…} },
  "score": 12345, "listed": true, "profile": true
}
```
`change` is percent, null when the window has no earlier price. `vol` is in USD. `profile` is true when a signed profile exists.

## Routes
| Route | Returns |
|---|---|
| `GET /api/coins?tab=trending\|new\|volume\|gainers&window=m5\|h1\|h6\|h24&limit=50&offset=0` | `{ coins: Summary[], total, solUsd, updatedAt }`. trending = `compareRank` over listed coins; new = newest `createdAt`; volume = `vol[window]`; gainers = `change[window]` (listed only) |
| `GET /api/search?q=` | `{ coins: Summary[] }` (mint exact, or symbol/name prefix; max 20) |
| `GET /api/coin/:mint` | `{ coin: Summary & { decimals, supply, creator, updateAuthority, mintAuthority, freezeAuthority, pool, curve, reservesSol }, profile: Profile\|null, flags: Flag[] }` or 404 |
| `GET /api/candles/:mint?res=1m\|5m\|15m\|1h&from=` | `{ candles: [{ t, o, h, l, c, v, buys, sells }] }`. o/h/l/c are USD price, v is USD volume; `t` is the bucket start |
| `GET /api/trades/:mint` | `{ trades: [{ sig, t, side: "buy"\|"sell", sol, tokens, priceUsd, user }] }`, the last 50 since the indexer last restarted |
| `GET /api/profile/:mint` | `Profile` or 404 |
| `GET /api/profile/:mint/banner` | the banner image bytes |
| `POST /api/profile` | body `{ mint, signer, issued, fields, banner?: base64, signature: base64 }`; 200 `Profile`, 400/403 `{ error }` |
| `GET /api/profiles.json` | `{ profiles: Profile[] }`, every profile with its signature, for anyone to verify |
| `GET /api/health` | `{ connected, lastEventAt, lagSec, eventsPerMin, tradesPerMin, coinsTracked, startedAt, dropped: { failed, spoofed, nonSolQuote, truncated } }` |

## Profile
```json
{ "mint": "…", "signer": "…", "role": "creator" | "updateAuthority" | "mintAuthority", "issued": 1796623055,
  "fields": { "description": "", "website": "", "x": "", "telegram": "", "discord": "" },
  "bannerSha256": "hex" | null, "message": "the exact signed text", "signature": "base64" }
```

## The signed message
The wallet signs this UTF-8 text exactly (`\n` line ends, no trailing newline):
```
opendex profile v1
mint: <mint>
signer: <signer>
issued: <unix seconds>
fields: <sha256 hex of JSON.stringify of fields with keys in this order: description, website, x, telegram, discord>
banner: <sha256 hex of the banner bytes, or "none">
```
The server rebuilds this text from the body, checks the Ed25519 signature, checks `canEdit(signer, coin)` and `newer(issued, previousIssued, now)` (src/rules.js), and validates the fields:
- description is 500 characters or fewer, plain text
- website is https
- x is an https://x.com/ or https://twitter.com/ link
- telegram is an https://t.me/ link
- discord is an https://discord.gg/ or https://discord.com/ link
- banner is png, jpeg or webp, 1 MB or less

Empty strings clear a field.

## Flag
`{ id: "mintAuthority" | "freezeAuthority" | "mutableMetadata" | "noProfile" | "new", level: "warn" | "info", text: "…" }`

## v1.1 additions (2026-12-07)

### Summary gets
```json
{ "makers": { "m5": 12, "h1": 140, "h6": 600, "h24": null },
  "curvePct": 63.2,
  "spark": [0.0000121, 0.0000125, "...", 0.0000131] }
```
- `makers[w]`: distinct wallets that traded the coin in the window. `null` when the indexer has not watched the whole window or the window is beyond what it keeps (see `makersWindow` in health).
- `curvePct`: pump.fun bonding-curve progress 0-100 from the latest curve trade (`100 * (1 - realTokenReserves / 793_100_000e6)`, clamped). `null` for coins not on a curve; 100 once complete.
- `spark`: up to 24 USD closes, oldest first, one per hour over the last 24 h, the last one the live price. Fewer points for younger coins. Empty array when unknown.

### `GET /api/coins` gets
- `tab` also accepts `graduating` (on-curve coins with a trade in the last hour, by `curvePct` desc) and `graduated` (completed coins, newest completion first; `completedAt` is added to the summary for these).
- Filters, all optional, all numbers, applied after the tab's own filter and order: `minLiq`, `maxLiq`, `minMcap`, `maxMcap` (USD), `minVol`, `minTxns` (over `window`), `minAge`, `maxAge` (hours since `createdAt`; coins with unknown `createdAt` fail an age filter), `profile=1` (signed profile only), `venue=curve|amm`.
- `mints=a,b,c` (max 50, comma-separated): returns exactly those coins in the given order, skipping unknown ones; `tab` and filters are ignored. Used by watchlists and multicharts.

### `GET /api/coin/:mint` gets `stats`
```json
"stats": { "m5": { "buys": 3, "sells": 1, "buyVolUsd": 120, "sellVolUsd": 40, "makers": 3, "buyers": 2, "sellers": 1 }, "h1": {}, "h6": {}, "h24": {} }
```
Same nulls rule for makers/buyers/sellers as `makers`.

### `GET /api/traders/:mint`
`{ traders: [{ wallet, buys, sells, boughtSol, soldSol, boughtUsd, soldUsd, tokensBought, tokensSold, netUsd, firstT, lastT }], since }`. Top 50 wallets by `boughtUsd + soldUsd` over what the indexer keeps (`since` = unix s where the returned totals start: the complete span, or earlier when a wallet's totals reach back further). Cached 5 s per coin. `netUsd = soldUsd - boughtUsd` (realised flow, not PnL).

### `GET /api/holders/:mint`
`{ holders: [{ owner, account, amount, pct, label }], top10Pct, supply, at }`. The 20 largest token accounts from RPC (`getTokenLargestAccounts`, owners from `getMultipleAccounts`), cached 60 s. `label` is `"curve"` when the owner is the coin's pump.fun curve, `"pool"` when it is the coin's PumpSwap pool, else null. `top10Pct` is the top 10 excluding curve and pool. `curve` is derived from the mint when we never saw its CreateEvent. 404 for unknown coins; 502 when RPC fails. At most 12 fresh holder fetches per minute for the whole service: over that, a stale cached answer is served, or 503 "Holder data is busy, try again in a minute." when there is none. Per IP: 20 requests a minute (best effort per Worker isolate, on top of the shared 120 a minute).

### `GET /api/trades/:mint`
Unchanged shape. Optional `?maker=<wallet>` returns only that wallet's trades from the same ring.

### Dev activity
- Trades and traders get `dev: true` when the wallet is the coin's creator (`creator` or `origCreator`).
- `flags` on `/api/coin` gets `{ id: "devSold", level: "warn", text: "The creator has sold X% of what they bought in the time we've watched." }` (without the percentage when they bought nothing in that time) once the creator's wallet has a sell in the traders data.

### Clarifications (backend, 2026-12-07)
- `stats` is inside the `coin` object of `/api/coin/:mint` (next to `decimals`, `creator`), not at the top level. `devSold` goes in `flags`.
- Summary `completedAt` is present on every completed coin that has one (not only on the `graduated` tab); coins that completed before this version have none and sort last.
- Filter and `mints` params that are not numbers or valid addresses: a non-numeric filter is ignored, numbers are clamped to 0..1e15, an unknown `venue` is ignored. `mints` with more than 50 entries or any invalid address is a 400. `trades?maker=` with an invalid address is a 400.
- Buy/sell volume only counts minutes stored after this version (older candle rows have no split), so `buyVolUsd + sellVolUsd` can be less than `vol` for a window that reaches back before the deploy.
- Wallet stats are memory only and capped (about 130k wallet-coin pairs). Under load `makersWindow` in `/api/health` shrinks below 3600, and then `makers`/`buyers`/`sellers` for `h1` and longer are `null`. `h24` is always `null`. `traders.since` is where the returned totals start; a wallet evicted and seen again can show partial totals.
- Trades and traders carry `dev: true|false`. `/api/traders` and `/api/holders` are 404 for coins we have never seen. `holders.amount` and `supply` are in whole tokens.

### Health fields (2026-12-07)
`makersWindow` (seconds of complete makers/buyers/sellers history, up to 24 h), `makerEntries`, `tradersWindow` (seconds covered by `/api/traders`, up to 6 h), `walletEntries`. Makers counts hash each wallet to 32 bits per coin, so two wallets can very rarely be counted as one.
Graduated pump.fun coins are priced only from the PumpSwap pool pump.fun migrated them into (derived from the mint). Curve progress uses the coin's own starting token reserves when we saw its CreateEvent, else pump.fun's standard 793,100,000.

### Likely fakes (2026-12-08)
Rules and thresholds: `src/rules.js` (`suspectSelf`, `tickerOwners`), explained at `/rules#fakes`. They are a display rule, separate from the Lean-proved rank.
- Every Summary gets `suspect: string[]`, empty for a clean coin, else any of `"seeded"` (off the curve, `liqUsd > mcapUsd`), `"dust"` (`liqUsd < 2000` and `vol.h1 > 20000`, or off the curve with `liqUsd` under 100 or null), `"wash"` (at least 300 trades in `h1` and more than 50 per `makers.h1`; skipped when `makers.h1` is null), `"copy"` (a coin with more `liqUsd` and no other reason holds this ticker, case-insensitive, leading `$` ignored). A `"copy"` coin also gets `copyOf: <mint of that coin>`.
- `GET /api/coins` (tab mode) leaves out coins with any reason unless `suspect=1`, and returns `hidden`: how many coins in the tab were left out, counted before the other filters (0 when `suspect=1`). `mints=` mode never hides.
- `/api/search` returns them after the clean ones. `/api/coin/:mint` always answers, with one `warn` flag per reason (`id` = the reason; the `copy` flag carries `copyOf`).
