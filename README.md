# Sightline for Even G2

Mirror a TradingView tab or view charts from Kraken and Interactive Brokers on the 576 × 288 glasses display.

**From GitHub** install Node.js 24, then run `npm ci`, `npm run build` and `node start.mjs --open` in the project folder. Continue with pairing below. The prebuilt Sightline ZIP includes the web assets and can skip the npm commands.

## Mirror a TradingView tab

1. Pair the G2 in the Even Realities app (2.2.10 or newer). Sign in at https://hub.evenrealities.com/login with the same account, then fully quit and reopen the phone app to enable **Even Hub → Scan QR**.
2. Put the phone and computer on the same trusted Wi-Fi. Install Node.js 24 LTS from https://nodejs.org/ if needed.
3. If using the prebuilt ZIP, extract it and double-click **Start Sightline.cmd** on Windows or run `node start.mjs --open` on macOS or Linux. Keep the terminal open. Use Chrome or Edge at the address printed in the terminal.
4. Scan the pairing code with **Even Hub → Scan QR**. If you have several network adapters, choose the computer's Wi-Fi address below the code. Allow local network access and inbound TCP 8787 on the private network.
5. Open your chart in a separate browser tab. On the Sightline desktop page select **TradingView tab → Share TradingView tab** and pick that chart tab. Keep Even Hub open on the phone. The glasses follow the shared chart, including drawings and indicators. For larger details, maximize the chart, hide side panels and increase browser zoom. Dark charts work best.
6. Change **Glasses view** during sharing to magnify the center, right edge or lower right. Hide the watchlist first to keep the price scale on the right edge.
7. Use **Stop sharing** to return to phone controls. Press Ctrl+C in the terminal to end pairing. After a restart, refresh the desktop page and scan the new QR code.

Tab sharing samples the full selected tab roughly every two seconds. The source chart controls its market data and delays. Device transfer adds latency. The desktop process keeps the latest 576 × 288 image in memory for up to about ten seconds. The link in the QR code grants access over unencrypted local HTTP. Keep it private and use a trusted network. Your browser handles the TradingView sign-in.

## Interactive Brokers

Set up the desktop Client Portal Gateway and sign in on that computer. [Gateway instructions](IBKR.md)

Scan the QR code and choose **Markets → Interactive Brokers** on your phone. Select AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, SPY, QQQ or IWM. The desktop preview has independent controls. While the gateway is signed in, anyone with the pairing link can request those market charts. Keep the link private. Stop the server to revoke it.

The chart shows the latest bar timestamp in UTC. It checks for new data every 15 seconds and flags delayed, frozen and unknown availability. Closed sessions can show older prices.

## Voice search in the Even iOS app

Use the QR connection above. Allow **Local Network** for Even Realities in iOS Settings, keep the Even app in the foreground, and stop any shared TradingView tab to return to **Markets**. Voice search changes the local market chart. Control the shared TradingView chart from its browser tab.

- **iPhone dictation** — tap the search box, use the microphone on the iOS keyboard, say “Show Tesla” and tap **Search**. This works without a Deepgram key. You can also type in the same box.
- **G2 push-to-talk** — set `DEEPGRAM_API_KEY` in the desktop process environment before starting Sightline, then scan its QR code. Allow G2 microphone access. Hold the temple, speak after the long press registers and release to search. Alternatively, tap **Speak** and **Done** in Markets. On desktop these buttons use the computer microphone. [Deepgram console](https://console.deepgram.com/)
- Say one of the ten listed US stocks or ETFs by name or ticker, for example “Apple”, “Nvidia” or “S P Y”. These need the signed-in IBKR Gateway. “Bitcoin” and “Ethereum” use Kraken. Each search preserves the selected chart interval and style.

Push-to-talk sends up to six seconds of audio over local HTTP to the desktop, which forwards it over HTTPS to Deepgram Nova-3. Sightline keeps the API key on the desktop and processes audio in memory. Anyone with the pairing link can use the configured transcription service. Use trusted Wi-Fi and keep the code private.

## Use the phone independently

- **Markets** shows 48 candles or a line from Kraken's public USD markets, refreshed every 15 seconds with TradingView Lightweight Charts. The signed percentage measures change from the current candle's open. Hollow candles rise, filled candles fall. Swipe to change markets, tap to cycle intervals and double tap for the exit prompt.
- **Snapshot** displays a saved chart. Use TradingView's camera button to save a chart image, then choose it from the phone's photo library. This is a static view.
- The packaged **Sightline.ehpk** is for these two modes. Use the Even Hub developer portal to upload it as a private build under your own app identity. If the portal requires your assigned package ID, set it in app.json and rebuild. In the phone app use **Even Hub → Me → Apps → Private builds → Install**. To mirror a live browser tab, use the QR instructions above.

[Even local testing](https://hub.evenrealities.com/docs/test/local-testing) · [Private build installation](https://hub.evenrealities.com/docs/test/private-testing) · [TradingView snapshots](https://www.tradingview.com/support/solutions/43000482537-how-to-share-a-snapshot/)

## Develop

Use Node 24. Run `npm ci`, `npm run package`, then `npm test`. The package script type-checks, builds the phone and desktop assets into dist, and packs the Even Hub app. Run `npm start` for the pairing server. For the standalone phone app run `npm run dev` and point the Even Hub simulator at the Vite address.

TradingView Lightweight Charts™  
Copyright (с) 2025 TradingView, Inc. https://www.tradingview.com/

Bundled software licenses are in public/THIRD-PARTY.txt.
