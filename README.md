# Sightline for Even G2

## Mirror a TradingView tab

1. Pair the G2 in the Even Realities app (2.2.10 or newer). Sign in at https://hub.evenrealities.com/login with the same account, then fully quit and reopen the phone app to enable **Even Hub → Scan QR**.
2. Put the phone and computer on the same trusted Wi-Fi. Install Node.js 24 LTS from https://nodejs.org/ if needed. Extract the entire ZIP.
3. Windows users can double-click **Start Sightline.cmd**. On macOS or Linux, run `node start.mjs --open` from the extracted folder. The included build runs without npm install. Keep the terminal open. Use Chrome or Edge at the address printed in the terminal.
4. Scan the pairing code with **Even Hub → Scan QR**. If you have several network adapters, choose the computer's Wi-Fi address below the code. Allow local network access and inbound TCP 8787 on the private network.
5. Open your chart in a separate browser tab. On the Sightline desktop page select **TradingView tab → Share TradingView tab** and pick that chart tab. Keep Even Hub open on the phone. The glasses follow the shared chart, including drawings and indicators. For larger details, maximize the chart, hide side panels and increase browser zoom. Dark charts work best.
6. Use **Stop sharing** to return to phone controls. Press Ctrl+C in the terminal to end pairing. A new launch creates a new QR code.

Tab sharing samples the full selected tab roughly every two seconds. The source chart controls its market data and delays. Device transfer adds latency. The desktop process keeps the latest 576 × 288 image in memory for up to about ten seconds. The link in the QR code grants access over unencrypted local HTTP. Keep it private and use a trusted network. Your browser handles the TradingView sign-in.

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
