# opendex UI design

The owner asked for DexScreener's layout and behaviour, copied, with our own name, mark and accent. This file is the
system the front end in `public/` follows. It overrides the launch kit's defaults where the owner said otherwise (listed
at the end).

## References and what we take from each

| Reference | Seen how | What we take |
|---|---|---|
| DexScreener | owner's brief (its site blocks automated browsers) | The whole shell: slim left sidebar that collapses to icons, search with `/`, trending strip on the screener. The screener table: rank, token, price, age, txns, volume, makers, 5m/1h/6h/24h, liquidity, mcap; sortable headers; filters kept in the URL. The pair page: chart left, info panel right (price USD and SOL boxes, liquidity/mcap/FDV boxes, window tabs, txns/volume/makers split rows with a buy/sell bar, pair info rows with copy buttons), transactions table with a maker filter under the chart. Watchlist without an account. Multicharts. Compact list rows on phones. |
| GMGN | screenshots 2026-12-07 (token page, trending table, Trenches) | Pause the live feed while the pointer is over a list, and say it is paused. Tab row under the chart (Trades, Top traders, Holders). Price/MCap and USD/SOL toggles on the chart. Trade markers on candles, dev trades marked. Three live columns (Trenches). |
| Jupiter | screenshots 2026-12-07 (token page, trades tab, Pulse list) | Subscript-zero prices (`$0.0₄36`). A 24h sparkline column on wide screens. Star at the start of the row. Trades filter row (type, size). Copy and share icons in the token header. |
| Axiom Pulse | docs (research/screener-features.md) | New / Final stretch / Migrated as three columns. Curve progress drawn as a ring around the coin image. |
| pump.fun | owner's brief, 2026-12-08 (coin page) | Market cap as the coin's headline number. Bonding curve progress with the SOL in the curve. The creator's description and links on the coin page, and how long ago it was created. |

## Layout

- **Shell.** Sidebar 208 px (56 px collapsed, remembered in localStorage) at 1024 px and wider; below that a menu button
  opens it as a drawer. One link per place: Screener (lit on every screener tab, since the tabs live on the screener),
  Pulse, Multichart; then Watchlist with its count and the starred coins under it, live (avatar, symbol, 1h change, first 8,
  then "All n"; nothing when none are starred). Rules, API and GitHub are one quiet text row in the footer above the
  indexer's status. "List your coin" is only in the top bar. Top bar 52 px: search (`/` focuses it, arrows and Enter pick a result) and "List your coin".
- **Filters panel** (2026-12-12, from Padre's and GMGN's): keyword search and exclude on top, then Metrics / Audit / Socials
  tabs with a neutral count badge each, min–max rows with the unit inside the field, window-based rows tagged with the window
  (1H), "Show likely fakes" and Reset / Apply in the footer. Each list keeps its own filters (localStorage); a link with filters wins.
  On phones it is a bottom sheet.
- **Screener** (`/`, `/new`, `/graduating`, `/graduated`, `/gainers`, `/watchlist`): trending strip (36 px, scrolls
  sideways by hand, never moves by itself), one-line intro, controls (tabs, rank by, window, Filters), table.
- **Coin** (`/t/:mint`). Header: coin image (curve ring while on the curve), symbol and name, a meta line (venue, age,
  CA chip, the creator's links), then market cap, price with its SOL price, and liquidity; star, ··· and "Swap on
  Jupiter" on the right. When the main column is 1060 px or wider the header is one band. A "Likely fake" strip sits
  under the header when the coin trips a fake rule. Then the chart toolbar (one row), the chart, and the Transactions /
  Top traders / Holders pane. The info panel (340 px, 312 px under 1280 px) holds, in order: bonding curve (on the
  curve only), window tabs with txns, volume, net volume and makers, Audit, About, Details, and two quiet end lines
  (add a profile, chart credit). From 1100 px the page is the window's height: the window never scrolls, the pane and
  the panel scroll inside themselves, and the table head sticks. Under 1100 px it is one column and the panel becomes
  the Info tab (first on phones), in two columns from 700 px. Phones: symbol over name beside the actions, then the
  meta line, then the three numbers; the chart toolbar scrolls sideways inside itself, never the page.
- **Pulse** (`/pulse`): three columns New / Graduating / Graduated; one column at a time on phones.
- **Multichart** (`/multichart`): 2, 4 or 6 charts from the watchlist, or added by search.
- Content pages (`/list`, `/rules`) keep the shell and a 720 px text column.

## Type

One family: **Inter** (Google Fonts, variable, optical size axis), tabular figures on every number that changes.

| Role | Size / weight |
|---|---|
| Column headers and data labels | 11 px / 600, uppercase, 0.04em tracking. Only for labels of numbers, never above a heading |
| Meta, secondary lines | 12 px / 400-500 |
| Table and trades body | 13 px / 400-500 |
| UI text, buttons, inputs | 14 px / 500 |
| Section headings | 15 px / 600 |
| Coin symbol in the header | 18 px / 700 |
| Market cap in the coin header | 26 px / 700, 24 px on phones; price and liquidity beside it 15 px / 600 |
| Wordmark | 20 px / 700, -0.04em, lowercase, amber "o" |

## Colour

| Token | Hex | Use |
|---|---|---|
| `--bg` | `#0c0c0e` | page |
| `--panel` | `#111114` | sidebar, top bar, info panel, popovers |
| `--raise` | `#16161a` | inputs, stat boxes, segmented controls |
| `--raise-2` | `#1e1e23` | selected segment, hover on raised things |
| `--line` | `rgba(255,255,255,.07)` | 1 px hairlines |
| `--line-2` | `rgba(255,255,255,.12)` | input borders, dividers that must show |
| `--text` | `#ececea` | primary text |
| `--body` | `#bdbcb8` | secondary text |
| `--muted` | `#8f8e95` | labels and meta; 6.0:1 on `--bg`, 5.2:1 on `--raise-2` |
| `--accent` | `#f2b441` | brand "o", primary button, focus ring, filled star. Nothing else |
| `--up` | `#22c55e` | price up, buys |
| `--down` | `#f25858` | price down, sells |

Green and red mean direction only. Warnings are written in `--text` with an alert icon, not coloured.

## Spacing, radius, lines

- Spacing steps 4, 8, 12, 16, 20, 24, 32 px.
- Radius 4 px for chips and small controls, 6 px for buttons, inputs, boxes and popovers. Round only for coin images.
- Row heights: screener 44 px, trades 34 px, phone list row 60 px. Fixed, so live updates never move the page.
- Shadows only on popovers, the drawer and dialogs.
- Icons: Lucide (ISC licence), 1.5 px stroke, 14/16/18 px.

## Behaviour

- Lists refresh every 5 s. A price cell that changed flashes green or red for 0.9 s. While the pointer is over a list
  (or keyboard focus is inside it) updates stop and the controls say "Paused"; they resume on leave.
- Sorting a column re-orders the loaded rows and keeps each row's rank number. Rank by, window, tab and filters live in
  the URL, so a view can be bookmarked.
- Every number is formatted to three significant figures: `$237K`, `$12.3K`, `$1.24M`; prices with subscript zeros;
  ages `3m` / `5h` / `2d` that tick. A phone row shows MC and Vol, plus Liq from 390 px up; a stat that does not fit
  is dropped whole, never cut mid-number.
- Unknown values show "–" with a title saying why (makers outside the watched span, change with no earlier price).
  On the coin page a row with nothing to say is left out instead (dev holdings when the creator is unknown), and makers
  say how much of the window opendex has watched so far ("Counting: 28m of 1h watched", with a thin bar).
- Coin page, one number in one place: market cap, price and liquidity only in the header; price change only on the
  window tabs; the top 10 holders' share only in Audit (the Holders tab says it only when Audit isn't beside it); the
  fake-coin reasons only in the strip. The chart legend shows only while the pointer is on the chart, because at rest
  it would repeat the price.
- Holders come from RPC, so the coin page reads them only when Audit scrolls into view or the Holders tab opens, and
  both share one answer for 55 s.
- The creator's own description and links (token metadata) are marked "Written by the creator in the coin's metadata.
  opendex hasn't checked it." A signed profile replaces them.
- Secondary links go in a "···" menu (arrows, Home/End, Esc, closes on a pick or an outside click). Copying the page link
  turns the ··· itself into a check for 1.5 s.
- SOL amounts in tight spots carry Solana's mark in one colour instead of the word.
- The "Likely fake" strip uses the sample-data hatch, words in `--text` with an alert icon, and links to the coin it
  copies and to the rules.
- Copying swaps the copy icon for a check for 1.5 s. No toasts.
- Skeleton rows while loading. Empty states are one line, only when a list is truly empty.
- Hover state on everything clickable, `:focus-visible` ring in amber, 44 px tap targets on phones.
- Reduced motion: no flashes, no row slides; everything else the same.
- Production shows only API data. Sample data runs only on localhost or with `?mock=1`, under a hatched "Sample data" bar.

## Banned

Badge and status pills, pulsing live dots, eyebrow or kicker text, icons in coloured circles, glow and gradient
decoration, toasts, emoji, marketing sections on app screens, a moving ticker tape, hue-tinted letter avatars, grey text
under 4.5:1, numbers not from the API.

## Where the owner overrides the launch kit

- Inter is allowed (kit: no Inter) and one family only (kit: three type roles), because the owner said so.
- No toast system: copy confirmation is an inline icon swap (owner).
- The trending strip stays because DexScreener has it and the owner asked for it; it never scrolls by itself. The coin
  page's info-panel boxes (price in USD and SOL, liquidity, market cap) became the header's number row in the
  2026-12-08 redesign the owner asked for, so each number shows once.
