# opendex

A free, open-source Solana screener. Every pump.fun and PumpSwap coin is listed automatically from its first trade. Nobody approves a listing and nobody pays for one.

- **Free profiles.** A coin's creator, update authority or mint authority signs one message with their wallet to set its description, links and banner. That signature is the whole fee.
- **Trending you can't buy.** The rank is a public formula over on-chain volume, trade count and liquidity. It has no payment input.
- **Proved in Lean.** The listing, trending and who-can-edit rules in [`src/rules.js`](src/rules.js) are mirrored in Lean 4 in [`lean/`](lean/) and proved there. A diff test runs 20,000 cases through both and checks that they agree.
- **Open data.** [`/api/profiles.json`](docs/API.md) has every profile with its signature, so anyone can verify them.

## How it works
One Cloudflare Durable Object holds a Solana `logsSubscribe` websocket on pump.fun (`6EF8…F6P`) and PumpSwap (`pAMM…EXEA`). It decodes their Anchor events and builds 1-minute candles and rolling stats.

- **Invoke stack.** An event counts only if pump.fun or PumpSwap emitted it, so another program can't print a fake trade.
- **Pool choice.** A coin's price comes from its pump.fun curve until it graduates, then only from the PumpSwap pool pump.fun migrated it into (derived from the mint). Coins launched straight on PumpSwap use the pool holding the most SOL. A fake or dust pool can't move the price.
- **Storage.** One row per coin per closed minute goes to the object's SQLite. Everything else is kept in memory.

The API is in [`docs/API.md`](docs/API.md). The UI is plain HTML, CSS and JS in [`public/`](public/), with [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache-2.0) for the chart.

## Run it
You need Node 20 or later, a Solana RPC URL with websockets (for example Helius), and a Cloudflare account to deploy.

```sh
npm install
echo 'SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=YOUR_KEY' > .dev.vars
npx wrangler dev          # http://localhost:8787
npm test                  # unit tests; also the Lean diff when `lake` is installed
```

To check the proofs, install [elan](https://github.com/leanprover/elan), then run `cd lean && lake build`.

To deploy, run `npx wrangler deploy`, then `npx wrangler secret put SOLANA_RPC_URL`.

## Not done yet
- Only pump.fun and PumpSwap pools quoted in SOL; no other DEXes or chains.
- No wash-trade filter.
- No unique-maker counts.
- No history from before the indexer started.

## Licence
MIT. See [LICENSE](LICENSE).
