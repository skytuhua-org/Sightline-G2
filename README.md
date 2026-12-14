# Sightline for Even G2

See US stocks, crypto and your IBKR portfolio on Even G2. Sightline draws up to 48 bars on the 576 × 288 display using TradingView Lightweight Charts. No TradingView subscription is required.

## G2 menus

| Home | Zoom |
| --- | --- |
| ![Portfolio value and P&L beside the native menu](docs/g2-home.png) | ![Zoom set to 24 bars with the cursor on 12 bars](docs/g2-zoom.png) |

| Holdings | Quote |
| --- | --- |
| ![Native holdings list](docs/g2-holdings.png) | ![Native quote and average cost](docs/g2-quote.png) |

Even Hub simulator captures with sample data. Swipe to move the outline and tap to choose. The left side shows the current setting until you confirm a new one. Double tap to go back one level. From Home, double tap or choose **Exit…** to open the exit prompt.

## Use just your iPhone and G2

For a phone-only IBKR snapshot without a manual CSV upload, see [Set up Sync from IBKR Flex](IBKR.md#phone-only-ibkr-snapshots).

1. Pair G2 in Even Realities 2.2.10 or later. Upload **Sightline.ehpk** in the [Even Hub portal](https://hub.evenrealities.com/login). If the portal assigns a different package ID, update app.json and rebuild using the Develop instructions below.
2. For a private build use **Even Hub → Me → Apps → Private builds → Install** and launch from the phone. For the glasses menu, promote the build from Private to Beta in Builds. Add your Even account under Testing group, accept the email invite, check that your status is Active, then install under Beta tester. [Beta instructions](https://hub.evenrealities.com/docs/test/beta-testing)
3. Under **Charts → US stocks**, enter a ticker like NVDA and tap the search icon. G2 opens a text quote by default. Swipe to change symbols and tap for the chart menu. Select **Show full chart** for a graphical chart or **Show fast quote** to return to text. Swipe through the options and tap to select. Choose **Zoom** for 6, 12, 24 (default), 36 or 48 bars. Fewer bars give you wider candles. The percentage compares the last candle's close with its open. Hollow candles rise and filled candles fall.
4. In IBKR Mobile, save an English single-account Activity Statement as CSV with NAV, Open Positions, Financial Instrument Information and the Realized & Unrealized Performance Summary. In Sightline choose **Portfolio → Import IBKR statement** or **Paste statement text**. The portfolio reflects the statement period. Import a newer statement to update it. When local storage is available, Sightline keeps the parsed snapshot on this device until you clear it. [IBKR Mobile statements](https://www.ibkrguides.com/iphone/statements.htm)
5. Swipe from portfolio stats to browse the holdings list. Tap a highlighted holding to open its chart, then swipe to return. On your phone, tap a position to expand its details or tap **Chart** beside it. The public feed needs a recognizable US listing in USD. Opening a chart sends that ticker to the price provider.

### Optional live US stock prices

After importing a statement or syncing Flex, open **Portfolio → Live US prices · Finnhub**. Enter a [free personal Finnhub key](https://finnhub.io/register) and tap **Start quotes**. Enter only a Finnhub key. The phone sends stock symbols and this key to Finnhub over encrypted connections. The key is included in request URLs, so keep network logs private. Sightline keeps the key in memory until you stop quotes, clear the statement or leave the page.

The portfolio follows the first 50 distinct supported US symbols. Opening a US stock switches the subscription to that symbol. A [single trade stream](https://finnhub.io/docs/api/websocket-trades) supplies trade updates, batched for display every two seconds. The holdings menu freezes values when opened to preserve scroll focus. Select a row for ongoing quotes. Charts, overview, movers and alerts still use their original price sources.

The [free plan](https://finnhub.io/pricing) allows 60 HTTP calls per minute. One request per symbol seeds the previous close. Calls are spaced at least 1.25 seconds apart in the running app. If streaming is blocked, snapshots refresh roughly every five seconds for a single symbol or over a minute for 50. A rate-limit response pauses HTTP requests for at least 61 seconds. Other apps using the same key can consume its allowance.

Quotes older than two minutes drop out of estimates, including during market closures. Daily P&L uses report quantity times the difference from previous close. Unrealized P&L adjusts reported unrealized gains by the change since the mark, or uses average cost when available. Estimated net liquidation adjusts statement NAV by changes in position value. Account estimates require a USD account and fresh prices for every position. Cash and realized P&L remain dated. New trades, transfers, fees, FX movements and corporate actions can invalidate these estimates. Sync a new report to update quantities and cost basis.

**Overview** shows SPY, QQQ and up to two other eligible US stocks ranked by absolute position value in your imported statement. Each sparkline covers up to 20 trading days. Daily change compares the two latest daily closes. Swipe to select a row and tap for the chart. Double tap to return.

**Favorites, movers, alerts, indicators and cost basis** work directly on iPhone and G2:
- **Favorites** — Star a chart on iPhone or from the G2 chart menu, reorder them under **Overview**, and swipe through your saved list on G2.
- **Portfolio movers** — Open **Movers since statement** from an imported portfolio or the G2 chart menu to rank eligible US stocks by unadjusted daily close change since the statement end date (ten holdings per batch, with a prompt to check more).
- **Price alerts** — Tap the bell icon on any US stock or crypto chart to save up to five one-shot targets locally. Alerts check once per minute while Sightline is visible and display a notification on iPhone and G2.
- **Chart indicators** — Choose **SMA 20**, **RSI 14**, or **Volume** (one at a time) from the phone picker or G2 chart menu.
- **Cost basis line** — Holding charts display a dashed **Avg** line at your per-share average cost when the holding and chart currency match. Toggle it on the phone or in the G2 chart menu.

US stock history comes from [Fintable](https://fintable.io/docs) and covers IEX trades. It may be cached or delayed. Sightline checks every minute at 1m, 5m, 15m, 1h and 1D. **Crypto** checks Kraken's public USD prices every 15 seconds and also supports 4h. **Snapshot** displays a static chart image saved with TradingView's camera button.

Keep Even running. iOS can suspend updates when locked or backgrounded, especially on private builds. Sightline refreshes markets and portfolios on return and remembers the standalone chart settings when storage is available. [Even lifecycle](https://hub.evenrealities.com/docs/build/background-lifecycle)

## Pair with a computer for IBKR sync or tab sharing

**From GitHub** install Node.js 24, then run `npm ci`, `npm run build` and `node start.mjs --open` in the project folder. The prebuilt Sightline ZIP includes the web assets and can skip the npm commands.


1. Pair the G2 in the Even Realities app (2.2.10 or newer). Sign in at https://hub.evenrealities.com/login with the same account, then fully quit and reopen the phone app to enable **Even Hub → Scan QR**.
2. Put the phone and computer on the same trusted Wi-Fi. Install Node.js 24 LTS from https://nodejs.org/ if needed.
3. If using the prebuilt ZIP, extract it and double-click **Start Sightline.cmd** on Windows or run `node start.mjs --open` on macOS or Linux. Keep the terminal open. Use Chrome or Edge at the address printed in the terminal.
4. Scan the pairing code with **Even Hub → Scan QR**. If you have several network adapters, choose the computer's Wi-Fi address below the code. Allow local network access and inbound TCP 8787 on the private network.
5. For IBKR, follow the next section. To mirror TradingView, open your chart in a separate browser tab. On the Sightline desktop page select **TradingView → Share TradingView tab** and pick that chart tab. Keep Even Hub open on the phone. Choose **TradingView** on the phone or **TradingView tab** in the G2 menu to start viewing. The glasses follow the shared chart, including drawings and indicators. For larger details, maximize the chart, hide side panels and increase browser zoom. Dark charts work best.
6. Change **Glasses view** during sharing to magnify the center, right edge or lower right. Hide the watchlist first to keep the price scale on the right edge.
7. On the phone switch between **TradingView** and **Charts** while sharing. On G2 tap in a market chart, choose **TradingView tab** and tap the mirrored chart to return. Use **Stop sharing** on the desktop to end the stream. Press Ctrl+C in the terminal to end pairing. After a restart, refresh the desktop page and scan the new QR code.

Tab sharing samples the full selected tab roughly every two seconds. The source chart controls its market data and delays. Device transfer adds latency. The desktop process keeps the latest 576 × 288 image in memory for up to about ten seconds. The link in the QR code grants access over unencrypted local HTTP. Keep it private and use a trusted network. Your browser handles the TradingView sign-in.

## Interactive Brokers

Set up the desktop Client Portal Gateway and sign in on that computer. [Gateway instructions](IBKR.md)

Check **Portfolio** on the desktop first. Enable **Share portfolio** only on trusted Wi-Fi. Anyone with the QR link can then read balances and positions across the available accounts over local HTTP. On the paired phone tap **Portfolio → Refresh**, choose a masked account and check the amounts against IBKR. The portfolio checks every 20 seconds and the server caches each snapshot for 15 seconds. Disable sharing to stop further portfolio requests from paired devices. Already displayed information can persist until refresh.

Open a stock holding to chart its IBKR contract. You can switch to **US stocks** for supported USD listings. Under **Charts → IBKR**, the preset list includes AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, SPY, QQQ and IWM. Anyone with the pairing link can request these public-symbol charts while the Gateway is signed in. Stop the server to revoke the link.

Sightline checks IBKR prices every 15 seconds and flags delayed, frozen and unknown availability on the phone. Closed sessions can show older prices.

## Voice search in the Even iOS app

Voice search changes the local market chart. Control the mirrored TradingView chart from its browser tab.

- **iPhone dictation** — tap the search box, use the microphone on the iOS keyboard, say “Show Tesla” and tap **Search**. This works without a Deepgram key. You can also type in the same box.
- **G2 push-to-talk** — set `DEEPGRAM_API_KEY` in the desktop process environment before starting Sightline, then scan its QR code. Allow G2 microphone access. Hold the temple, speak after the long press registers and release to search. Alternatively, tap **Speak** and **Done** in Charts. On desktop these buttons use the computer microphone. [Deepgram console](https://console.deepgram.com/)
- Say “Apple”, “Nvidia” or “S P Y” for stock charts. “Bitcoin” and “Ethereum” use Kraken. Say “Portfolio” to return to the account overview.

Push-to-talk sends up to six seconds of audio over local HTTP to the desktop, which forwards it over HTTPS to Deepgram Nova-3. Sightline keeps the API key on the desktop and processes audio in memory. Anyone with the pairing link can use the configured transcription service. Use trusted Wi-Fi and keep the code private.

[Even local testing](https://hub.evenrealities.com/docs/test/local-testing) · [Private build installation](https://hub.evenrealities.com/docs/test/private-testing) · [TradingView snapshots](https://www.tradingview.com/support/solutions/43000482537-how-to-share-a-snapshot/)

## Develop

Use Node 24. Run `npm ci`, `npm run package`, then `npm test`. The package script type-checks, builds the phone and desktop assets into dist, and packs the Even Hub app. Run `npm start` for the pairing server. For the standalone phone app run `npm run dev` and point the Even Hub simulator at the Vite address.

### Checking the glasses display

G2 handles list focus and scrolling locally. Menus, portfolio stats, holdings, movers, market overview, quotes, errors and price alerts use native lists and text. Identical pages are skipped, and a changed heading or value can update in place. Opening a market starts in quote mode. Full charts, snapshots and mirrored tabs use four image containers and skip unchanged tiles while displayed.

For a device check, navigate **Home → Charts**, tap the quote, then choose **Zoom**. Swipe past the active value and back, select **12 bars**, then reopen Zoom to check the applied value. Double tap back through the menus. Check that a portfolio refresh preserves focus when the list stays the same, and that reconnecting restores the display. The simulator can verify layout and bridge call counts, but Bluetooth latency requires a paired G2.

TradingView Lightweight Charts™  
Copyright (с) 2025 TradingView, Inc. https://www.tradingview.com/

Bundled software licenses are in public/THIRD-PARTY.txt.
