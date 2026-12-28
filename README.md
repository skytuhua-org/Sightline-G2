# Sightline for Even G2

Sightline is an open-source Even Hub app that puts US stock quotes, charts and your brokerage portfolio on Even G2 glasses. It runs on your phone inside the Even Realities app and drives the 576 × 288 glasses display over Bluetooth — multi-period candlesticks (up to 390 bars across 1D to 5Y ranges and 1m to 1M bar sizes, with instant zoom in/out) drawn with TradingView Lightweight Charts, plus native menus for portfolio stats, holdings, movers and alerts. No TradingView subscription is required.

Sightline has no accounts, no backend and no analytics. Portfolios come from positions you add yourself, broker CSV/XML exports you import, or an optional read-only IBKR Flex sync. Your portfolio data is never uploaded anywhere; the only outbound traffic is price lookups (stock symbols) to Fintable or Finnhub, Flex tokens to IBKR, optional voice audio to Deepgram when you speak a command, and charts you choose to open on TradingView. See [Privacy and data flow](#privacy-and-data-flow).

## Features

- **Portfolio on your glasses** — net liquidation, daily/unrealized/realized P&L, cash and margin figures from your imported report, browsable in paged native panels.
- **Default portfolio** — until you add your own, Sightline shows one share each of AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, SPY, QQQ and IWM at recent prices. It is never saved, and your first import or position replaces it.
- **Holdings, quotes and charts** — swipe through positions, open a quote, then a candlestick or line chart across 1D, 5D, 1M, 3M, 6M, 1Y or 5Y time periods with 1m, 5m, 15m, 1h, 1D, 1W or 1M bar sizes (up to 390 bars, plus zoom in/out on phone and G2).
- **Search and voice entry** — search hundreds of US stocks and ETFs by ticker or company name, or connect a personal Deepgram key ($200 free starter credit) to search stocks, add favorites and log holdings (stock, share quantity and price) by voice on your phone or G2.
- **Broker-neutral import** — IBKR Activity Statement CSV and Flex XML, positions CSVs from Fidelity, Schwab and other brokers, activity-history CSVs from eight brokers, and a manual column-mapping fallback. [Full matrix](#import-a-portfolio).
- **Optional live estimates** — a free personal Finnhub key reprices up to 50 US positions in near real time, clearly labeled as estimates.
- **Market overview** — SPY, QQQ and up to two of your largest eligible US positions with 20-day sparklines.
- **Portfolio movers** — ranks your holdings by daily close change since the report end date.
- **Favorites** — search, speak or star US stocks on the phone or glasses, reorder them and swipe through them on G2.
- **Price alerts** — up to five one-shot targets stored on the phone, checked once a minute while Sightline is open and visible, shown on phone and glasses. Public prices can be up to an hour old; with a Finnhub key, alerts use live prices.
- **Chart indicators** — SMA 20, RSI 14 or Volume (one at a time) across any time period or zoom level.
- **Snapshots** — display a static PNG, JPEG or WebP chart image (up to 8 MiB) saved with TradingView's camera tool.

US stock history comes from [Fintable](https://fintable.io/docs) and covers IEX trades; it may be cached or delayed. Charts and quotes are for US-listed stocks and ETFs in USD — there is no crypto, forex or non-US market support.

## Install Sightline

Sightline is not yet listed in the public Even Hub app catalog. You install it as a **private build** tied to your own Even Hub developer account — the same sideloading path Even documents for personal apps.

You need: Even G2 glasses, the Even Realities phone app 2.2.10 or later, and an Even Hub developer account.

1. Pair your G2 in the Even Realities app.
2. Download `Sightline-x.y.z.ehpk` and `Sightline-x.y.z.ehpk.sha256` from [GitHub Releases](https://github.com/skytuhua-org/Sightline-G2/releases), or build them yourself with `npm run package` (see [Development](#development)).
3. Verify the download before installing: `certutil -hashfile Sightline-x.y.z.ehpk SHA256` on Windows or `shasum -a 256 Sightline-x.y.z.ehpk` on macOS/Linux should match the `.sha256` file.
4. Open the [Even Hub portal](https://hub.evenrealities.com/login), go to your project's **Builds** tab and upload the `.ehpk`. It appears under **Private builds**. **Package IDs are globally unique:** if the portal rejects `com.skytuhua.sightline` as already taken, change `package_id` in `app.json` to a unique reverse-DNS name you control and rebuild.
5. On your phone open **Even Hub → Me → Apps → Private builds → Install**, then launch Sightline from the phone.
6. Optional: to start Sightline from the **glasses menu** instead of the phone, promote the build from Private to Beta in the portal, add your Even account to the testing group, accept the email invite and install under Beta tester. [Even beta testing](https://hub.evenrealities.com/docs/test/beta-testing)

Private builds are tied to your own account; sharing a build with other people requires the Beta path. iOS can suspend private builds when the phone is locked — keep the Even app running, and expect to relaunch after long lock periods. [Even lifecycle](https://hub.evenrealities.com/docs/build/background-lifecycle)

## Using Sightline: phone and glasses together

The phone is where you import portfolios, search tickers, enter keys and pick settings. The glasses are for glanceable browsing — every screen is usable without touching the phone.

| Home | Zoom |
| --- | --- |
| ![Portfolio value and P&L beside the native menu](docs/g2-home.png) | ![Zoom set to 24 bars with the cursor on 12 bars](docs/g2-zoom.png) |

| Holdings | Quote |
| --- | --- |
| ![Native holdings list](docs/g2-holdings.png) | ![Native quote and average cost](docs/g2-quote.png) |

Even Hub simulator captures use sample data.

| Gesture | On G2 |
| --- | --- |
| Swipe | Move through a list. On a quote, browse the next or previous symbol in that group. |
| Tap | Select a row, or open options for the current quote or chart. |
| Double tap | Go back one step. A chart returns to its quote; a quote returns to its list. |
| Hold | Jump to Home from a list, quote, chart or snapshot. |

Double tap retraces the screens you actually opened. For example, from **Favorites → MSFT → Show chart**, changing zoom and swiping to another stock keeps you in the chart; double tap once for that stock's quote and again for Favorites. If a picker is open, double tap cancels it; applying a setting closes the picker and options together.

Sightline opens directly on **Home**, displaying your portfolio summary alongside Holdings, Movers, Favorites, Overview and **Exit…** (plus Voice search and Add holding when a Deepgram key is active). Double tapping on Home, or choosing **Exit…**, opens Even's system exit dialog. Declining it returns you to Home. Opening a quote from Holdings, Movers, Favorites or Overview remembers the exact list page you left, and if you remove the last favorite, Back skips the empty list.

To compare positions, open **Holdings**, tap a symbol and swipe through the other supported holdings. **Movers**, **Favorites** and **Overview** each keep their own browsing order. Tap or double tap to dismiss a price alert.

## Import a portfolio

On the phone, open **Portfolio → Import portfolio file** (or **Paste CSV text**). Files up to 10 MB are decoded as UTF-8 with a Windows-1252 fallback and parsed entirely on the device. **PDF and Excel files are not supported** — export or re-save the data as CSV (for Questrade, save the native xlsx export as CSV first).

### Supported formats

Positions CSVs are preferred: they reflect what you actually hold, including transferred-in shares. Activity-history imports reconstruct positions from executed stock buys and sells, so they are **estimates that require complete history since the positions were opened** — quantities and average cost only, with no cash, NAV or prices. Sightline is single-account: files that mix several accounts are rejected wherever the format makes that detectable. Always export one account at a time.

| Broker | Positions CSV | Activity history CSV | Notes |
| --- | --- | --- | --- |
| Interactive Brokers | Verified — Activity Statement CSV or Flex XML | — | Richest import: balances, NAV, realized/unrealized P&L. [Setup](#interactive-brokers) |
| Fidelity | Verified | Verified | |
| Charles Schwab | Verified | Verified | Export one account at a time |
| E*TRADE | Verified generic layout | — | |
| Merrill Edge | Verified generic layout | — | Real exports omit cost basis, so average cost can be empty |
| Robinhood | — | Verified | |
| Webull | — | Verified | |
| tastytrade | Not reliably supported | Verified for current exports | Older tastyworks-era activity exports are not recognized |
| Firstrade | — | Verified | |
| Moomoo | Unverified | Verified for the combined fill history | Positions exports may misclassify option rows; prefer the activity export |
| Questrade | Unverified | Corroborated layout, not confirmed against a raw export | Native export is xlsx — save as CSV first |
| TradeStation | Unverified | — | No public sample of the positions layout could be confirmed |
| Vanguard | Recognized — positions-only and common combined exports | — | Combined files import positions before the transaction section; Vanguard transactions, cost basis and currency are not imported |
| Any other broker | May auto-detect, or use manual column mapping | — | Mapping is positions-only; symbol and quantity columns are required |

"Verified" means the parser layout was checked against real or documented export samples. "Unverified" means the export may auto-detect through the generic positions layout but can import incomplete data — treat results with care or use manual mapping. "—" means there is no verified support for that export kind; a positions CSV may still auto-detect or import through manual mapping.

Rules that apply to every broker:

- **Equity positions only.** IBKR positions reports may include signed short stock rows; other positions CSVs and all activity-history reconstruction reject shorts rather than guess sign or cost conventions. Option rows are skipped where recognized, but bonds, CDs, crypto and other non-equity rows are not reliably classified and may import as stock-like rows or be skipped.
- **Corporate actions, transfers and short sales** in an activity history either stop the import with an explanation or invalidate the reconstruction. When in doubt, use a positions CSV.
- **Duplicate or repeated sections** (pagination, multi-section exports) are rejected rather than silently double-counted. Export one positions table at a time.
- Charts, quotes and live estimates are only available for US-listed USD stocks; other currencies and exchanges import as positions but show no chart.

If a positions CSV is not recognized, Sightline offers **manual column mapping**: choose the symbol and quantity columns (price, market value, average cost, name and currency are optional) and import positions only. The raw CSV text stays in memory and is never saved.

## Interactive Brokers

Sightline started as an IBKR app and supports it most deeply. Two paths:

- **Activity Statement CSV** — in IBKR Mobile or Client Portal, save an English single-account Activity Statement as CSV including Net Asset Value, Open Positions, Financial Instrument Information and the Realized & Unrealized Performance Summary, then import it. The portfolio reflects the statement period; import a newer statement to update it. [IBKR Mobile statements](https://www.ibkrguides.com/iphone/statements.htm)
- **Flex Web Service sync** — a phone-only, read-only snapshot you can refresh without a desktop or a manual download. Setup takes a few minutes in Client Portal: see [IBKR.md — Interactive Brokers setup](IBKR.md).

## Optional live US stock prices

After importing, open **Portfolio → Live US prices · Finnhub**, enter a [free personal Finnhub key](https://finnhub.io/register) and tap **Start quotes**. Enter only a Finnhub key — never your IBKR token. The phone sends stock symbols and this key to Finnhub over encrypted connections; the key travels in request URLs, so keep network logs private. Sightline keeps the key in memory only, until you stop quotes, clear the portfolio or close or reload the app page.

The portfolio follows the first 50 distinct supported US symbols. A [single trade stream](https://finnhub.io/docs/api/websocket-trades) supplies updates batched every two seconds; opening a US stock switches the subscription to that symbol. The [free plan](https://finnhub.io/pricing) allows 60 HTTP calls per minute — one request per symbol seeds the previous close, spaced at least 1.25 seconds apart, and a rate-limit response pauses HTTP requests for at least 61 seconds. If streaming is blocked, snapshot polling refreshes a single symbol roughly every five seconds, or over a minute for 50. Other apps using the same key consume its allowance.

Quotes older than two minutes drop out of estimates, including during market closures. Daily P&L uses report quantity times the difference from previous close. Unrealized P&L adjusts reported unrealized gains by the change since the statement mark, or uses average cost when available. Estimated net liquidation adjusts statement NAV by changes in position value — account-level estimates require a USD account and fresh prices for every position. Cash and realized P&L remain dated. New trades, transfers, fees, FX movements and corporate actions can invalidate these estimates; sync or import a newer report to update quantities and cost basis.

## Privacy and data flow

Sightline is client-only software. There is no Sightline server, account, analytics or tracking. The app manifest limits network access to a small allowlist, each used only for its stated purpose:

| Data | Stays on this device | Sent to |
| --- | --- | --- |
| Portfolio files, positions, balances, account numbers | Parsed locally. Saved on this phone **unless you turn it off** | Never transmitted |
| IBKR Flex token and query ID | Memory only — never stored, must be re-entered each sync | IBKR only (`interactivebrokers.com`), in HTTPS request URLs |
| Finnhub API key | Memory only — paused while the page is hidden; forgotten when quotes stop or the page closes | Finnhub only, in request URLs |
| Deepgram API key and voice clips | Key in memory only — forgotten when cleared or the page closes; short mic audio only while you actively record | Deepgram only (`api.deepgram.com`), over encrypted WebSocket |
| Stock symbols you view or hold | — | Fintable (chart history, overview, movers, price-alert checks, ticker verification, default portfolio), Finnhub (live quotes, if enabled) |
| External links you open | — | TradingView chart URLs can include the symbol; GitHub support receives no app data |
| Favorites, price alerts, last chart settings | Saved on this phone | Never transmitted |
| Snapshots you pick | Memory only — never stored or uploaded | Never transmitted |

**Your portfolio is saved on this phone.** An import or a position you add is still there after you close the app. It is kept in the Even Realities app's own storage on the phone, with a copy in the page's local storage. Uncheck **Remember portfolio on this device** to delete the saved copy and keep later imports in memory only; Sightline remembers that choice. **Clear portfolio** removes the in-memory and saved portfolio. Secrets — the Flex token and Finnhub key — are never written to storage under any setting.

Because tokens and keys travel in request URLs to their own providers, avoid sharing network logs or screen recordings of those requests. If a Flex token is exposed, revoke it in IBKR Client Portal.

## Estimates, not investment advice

Sightline is an independent hobby project and is not affiliated with Even Realities, Interactive Brokers, Finnhub, Fintable, TradingView or any broker. All figures are **estimates for informational purposes only and are not investment advice**. Prices may be delayed, cached or incomplete (IEX trade coverage only). Imported positions can be stale, reconstructed activity histories can be wrong, and live estimates assume your positions have not changed since the report. Always verify quantities, prices and account figures with your broker before making any decision.

## Development

Requires Node 24.

```sh
npm ci              # install dependencies
npm run verify      # one build, then unit/browser/simulator checks and exact-dist packaging
npm test            # unit tests only (node --test)
npm run test:browser   # build, then Playwright browser integration checks
npm run test:simulator # build, then Even Hub glasses-simulator checks
npm run package     # standalone type-check, build and pack without running tests
```

For local testing run `npm run dev` and point the [Even Hub simulator](https://hub.evenrealities.com/docs/test/local-testing) at the Vite address. The browser suites serve the static build and exercise phone UI, navigation/back paths, broker imports, Flex sync and live quotes with synthetic data — no brokerage credentials or market-data keys are required. Set `CHROMIUM` to a local browser executable if Chromium is not auto-detected.

G2 handles list focus and scrolling locally; menus, stats, holdings, movers, quotes and alerts use native text/list containers, while charts and snapshots use four image tiles and skip unchanged content. Bluetooth latency and reconnection behavior can only be fully verified on paired hardware: navigate **Home → Overview**, tap a quote, choose **Show chart**, tap the chart and change **Zoom**, then double tap back through the menus and confirm a portfolio refresh preserves list focus.

## License

[MIT](LICENSE) © 2025–2026 Sightline contributors. Bundled third-party software licenses are in [public/THIRD-PARTY.txt](public/THIRD-PARTY.txt).

TradingView Lightweight Charts™
Copyright (c) 2025 TradingView, Inc. https://www.tradingview.com/
