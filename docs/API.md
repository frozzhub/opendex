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
