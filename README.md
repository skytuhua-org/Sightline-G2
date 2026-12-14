# Sightline for Even G2

Sightline runs on your phone in Even Hub and displays US stocks and IBKR portfolio estimates on Even G2. Sightline draws up to 48 bars on the 576 × 288 display using TradingView Lightweight Charts. No TradingView subscription is required.

## G2 menus

| Home | Zoom |
| --- | --- |
| ![Portfolio value and P&L beside the native menu](docs/g2-home.png) | ![Zoom set to 24 bars with the cursor on 12 bars](docs/g2-zoom.png) |

| Holdings | Quote |
| --- | --- |
| ![Native holdings list](docs/g2-holdings.png) | ![Native quote and average cost](docs/g2-quote.png) |

Even Hub simulator captures use sample data. Home shows the destinations available with your current report and favorites.

| Gesture | On G2 |
| --- | --- |
| Swipe | Move through a list. On a quote, browse the next or previous symbol in that group. |
| Tap | Select a row or open options for the current quote or chart. |
| Double tap | Go back one step. A chart returns to its quote. From Home, return to portfolio stats. From stats, open the exit prompt. |
| Hold | Jump to Home from a list, quote, chart, or snapshot. |

Tap portfolio stats to open Home. Choose **Exit…** to open the [exit prompt](docs/g2-exit.png). **Cancel** is selected first. Double tap or tap **Cancel** to go back. Only **Confirm exit** closes Sightline.

Double tap retraces the screens you opened. For example, from **Favorites → MSFT → Show chart**, changing zoom and swiping to another stock keeps you in the chart. Double tap once for that stock’s quote and again for Favorites. If a picker is still open, double tap cancels it and returns to options. Applying a setting closes the picker and options together.

Holdings remembers how you got there. Swiping in from portfolio stats returns you to the same stats page. Choosing Holdings from Home returns you to Home. Returning from a quote restores the list page you opened, even after a foreground refresh. If you remove the last favorite, Back skips the empty list.

To compare positions, open **Holdings**, tap a symbol and swipe through the other supported holdings. Double tap to return to the list. **Movers**, **Favorites** and **Overview** each keep their own browsing order. Tap or double tap to dismiss a price alert.

## Use just your iPhone and G2

For a phone-only IBKR snapshot without a manual CSV upload, see [Set up Sync from IBKR Flex](IBKR.md#phone-only-ibkr-snapshots).

1. Pair G2 in Even Realities 2.2.10 or later. Upload **Sightline.ehpk** in the [Even Hub portal](https://hub.evenrealities.com/login). If the portal assigns a different package ID, update app.json and rebuild using the Develop instructions below.
2. For a private build use **Even Hub → Me → Apps → Private builds → Install** and launch from the phone. For the glasses menu, promote the build from Private to Beta in Builds. Add your Even account under Testing group, accept the email invite, check that your status is Active, then install under Beta tester. [Beta instructions](https://hub.evenrealities.com/docs/test/beta-testing)
3. On G2, select **Quotes & charts** to browse symbols. Tap a quote to change the interval, add or remove a favorite, or choose **Show chart**. Tap the chart for interval, zoom, indicator, style and applicable cost basis controls. Choose **Zoom** for 6, 12, 24 (default), 36 or 48 bars. On your phone, **Charts** lets you search for a specific ticker. Fewer bars give you wider candles. The percentage compares the last candle's close with its open. Hollow candles rise and filled candles fall.
4. In IBKR Mobile, save an English single-account Activity Statement as CSV with NAV, Open Positions, Financial Instrument Information and the Realized & Unrealized Performance Summary. In Sightline choose **Portfolio → Import IBKR statement** or **Paste statement text**. The portfolio reflects the statement period. Import a newer statement to update it. When local storage is available, Sightline keeps the parsed snapshot on this device until you clear it. [IBKR Mobile statements](https://www.ibkrguides.com/iphone/statements.htm)
5. Swipe from portfolio stats to browse the holdings list. Tap a highlighted holding to open its quote, then double tap to return. On your phone, tap a position to expand its details or tap **Chart** beside it. The public feed needs a recognizable US listing in USD. Opening a chart sends that ticker to the price provider.

### Optional live US stock prices

After importing a statement or syncing Flex, open **Portfolio → Live US prices · Finnhub**. Enter a [free personal Finnhub key](https://finnhub.io/register) and tap **Start quotes**. Enter only a Finnhub key. The phone sends stock symbols and this key to Finnhub over encrypted connections. The key is included in request URLs, so keep network logs private. Sightline keeps the key in memory until you stop quotes, clear the statement or leave the page.

The portfolio follows the first 50 distinct supported US symbols. Opening a US stock switches the subscription to that symbol. A [single trade stream](https://finnhub.io/docs/api/websocket-trades) supplies trade updates, batched for display every two seconds. The holdings menu freezes values when opened to preserve scroll focus. Select a row for ongoing quotes. Charts, overview, movers and alerts still use their original price sources.

The [free plan](https://finnhub.io/pricing) allows 60 HTTP calls per minute. One request per symbol seeds the previous close. Calls are spaced at least 1.25 seconds apart in the running app. If streaming is blocked, snapshots refresh roughly every five seconds for a single symbol or over a minute for 50. A rate-limit response pauses HTTP requests for at least 61 seconds. Other apps using the same key can consume its allowance.

Quotes older than two minutes drop out of estimates, including during market closures. Daily P&L uses report quantity times the difference from previous close. Unrealized P&L adjusts reported unrealized gains by the change since the mark, or uses average cost when available. Estimated net liquidation adjusts statement NAV by changes in position value. Account estimates require a USD account and fresh prices for every position. Cash and realized P&L remain dated. New trades, transfers, fees, FX movements and corporate actions can invalidate these estimates. Sync a new report to update quantities and cost basis.

**Overview** shows SPY, QQQ and up to two other eligible US stocks ranked by absolute position value in your imported statement. Each sparkline covers up to 20 trading days. Daily change compares the two latest daily closes. Swipe to select a row and tap for its quote. Double tap to return.

**Favorites, movers, alerts, indicators and cost basis** work directly on iPhone and G2:
- **Favorites** — Star a chart on iPhone or choose **Add favorite** from a G2 quote, reorder them under **Overview**, and swipe through your saved list on G2.
- **Portfolio movers** — Open **Movers since statement** from an imported portfolio or **Home → Movers** on G2 to rank eligible US stocks by unadjusted daily close change since the statement end date (ten holdings per batch, with a prompt to check more).
- **Price alerts** — Tap the bell icon on a US stock chart to save up to five one-shot targets locally. Alerts check once per minute while Sightline is visible and display a notification on iPhone and G2.
- **Chart indicators** — Choose **SMA 20**, **RSI 14**, or **Volume** (one at a time) from the phone picker or G2 chart menu.
- **Cost basis line** — Holding charts display a dashed **Avg** line at your per-share average cost when the holding and chart currency match. Toggle it on the phone or in the G2 chart menu.

US stock history comes from [Fintable](https://fintable.io/docs) and covers IEX trades. It may be cached or delayed. Sightline checks every minute at 1m, 5m, 15m, 1h and 1D. **Snapshot** displays a static chart image saved with TradingView's camera button.

Keep Even running. iOS can suspend updates when locked or backgrounded, especially on private builds. Sightline refreshes markets and portfolios on return and remembers the standalone chart settings when storage is available. [Even lifecycle](https://hub.evenrealities.com/docs/build/background-lifecycle)

[Even local testing](https://hub.evenrealities.com/docs/test/local-testing) · [Private build installation](https://hub.evenrealities.com/docs/test/private-testing) · [TradingView snapshots](https://www.tradingview.com/support/solutions/43000482537-how-to-share-a-snapshot/)

## Develop

Use Node 24. Run `npm ci`, `npm run package`, then `npm test`. The package script type-checks, builds the phone assets into dist, and packs the Even Hub app. For local testing run `npm run dev` and point the Even Hub simulator at the Vite address.

### Testing the phone app

After building, serve the static files with `python3 -m http.server 5201 --bind 127.0.0.1 -d dist`. With Playwright and Chromium available, run `node tests/navigation.browser.cjs`, `node tests/phone.browser.cjs`, `node tests/flex.browser.cjs` and `node tests/live.browser.cjs`. Set `CHROMIUM` to a local browser executable if needed. The navigation script also runs the Back sequences in tests/back-paths.cjs. These checks use synthetic prices and reports. No brokerage credentials or market data keys are required.

### Checking the glasses display

G2 handles list focus and scrolling locally. Menus, portfolio stats, holdings, movers, market overview, quotes, errors and price alerts use native lists and text. Identical pages are skipped, and a changed heading or value can update in place. Opening a market starts in quote mode. Full charts and snapshots use four image containers and skip unchanged tiles while displayed.

For a device check, navigate **Home → Quotes & charts**, tap the quote, choose **Show chart**, then tap the chart and choose **Zoom**. Swipe past the active value and back, select **12 bars**, then reopen Zoom to check the applied value. Double tap back through the menus. Check that a portfolio refresh preserves focus when the list stays the same, and that reconnecting restores the display. The simulator can verify layout and bridge call counts, but Bluetooth latency requires a paired G2.

TradingView Lightweight Charts™  
Copyright (с) 2025 TradingView, Inc. https://www.tradingview.com/

Bundled software licenses are in public/THIRD-PARTY.txt.
