# Decisions

- **2026-12-07 Name:** opendex. Owner's call. An unrelated MIT repo, github.com/teop23/opendex (Solana trust card, 0 stars), uses the same name.
- **2026-12-07 What it is:** an open-source replacement for DexScreener, with free listing. Owner's call. DexScreener is closed source, so "fork" means building our own with the same kind of layout. We copy none of their code, name, logo or look.
- **2026-12-07 Lean:** the listing and trending rules are proved in Lean for the narrative. Owner asked.
- **2026-12-07 Scope of v1:** Solana only; pump.fun and PumpSwap, SOL-quoted pools; no coin, no swap fee.
- **2026-12-07 Profile proof:** a signed wallet message, not a memo transaction. Free and instant, and anyone can verify it from /api/profiles.json.
- **2026-12-07 Public repo:** github.com/frozzhub/opendex, public, MIT, like qday. Owner's call. Pushed from the scrubbed orphan branch `public` (no build logs, no sample coin logos).
- **2026-12-07 UI:** rebuilt to DexScreener's layout and behaviour (owner asked to copy it), own name/logo/accent kept.
- **2026-12-08 Chart legend:** the open/high/low/close line on the coin chart shows only while the pointer is on the chart, so it never repeats the price at rest. Owner chose to keep it hover-only.
- **2026-12-12 Top-10 holder rule:** hide any coin whose 10 biggest holders own more than 40% of the supply (curve and pool not counted). Owner set this for Trending; it joins the fake-coin rules, so it applies to every list and "Show likely fakes" brings them back.
- **2026-12-12 Holder profiles:** any wallet holding at least 0.1% of a coin's supply may sign its profile, as well as the coin's authorities. Balance read on chain when the profile is sent. The newest valid signature wins. Owner's call.
