# Sightline Privacy Policy

**Effective date:** December 28, 2026
**Package ID:** `com.skytuhua.sightline`

Sightline is a client-only open-source application for Even G2 glasses and the Even Realities companion app. Sightline operates **no backend servers, no user accounts, no analytics, and no telemetry**.

## 1. Data Stored Locally on Your Device

- **Portfolio files and positions:** Broker CSV and XML files are parsed locally on your phone. Positions and balances are saved on your phone, in the Even Realities app's storage and the page's `localStorage`, so they are still there when you reopen Sightline. Turn off **"Remember portfolio on this device"** to delete the saved copy and keep later imports in memory only, or delete everything at any time with **Clear portfolio**.
- **Preferences:** Your Favorites watchlist, price alerts, and last-viewed chart settings are stored the same way on your phone and are never transmitted to Sightline.
- **Snapshots:** Chart images selected from your photo album are rendered in memory for display on your glasses and are never uploaded or stored persistently.

## 2. Permissions Requested (`app.json`)

Sightline requests only the permissions required for its features:

1. **`g2-microphone`** — Captures short voice commands on Even G2 when you explicitly start a voice search or voice holding/favorite entry. Audio is streamed only while recording and only after you enter your own Deepgram API key.
2. **`phone-microphone`** — Captures short voice commands from your phone microphone when Even G2 microphone input is unavailable and you explicitly start voice input.
3. **`album`** — Allows you to pick a saved chart image (PNG, JPEG, or WebP) from your photo library to display as a static snapshot on Even G2. Images never leave your device.
4. **`network`** — Used exclusively for direct HTTPS/WSS connections from your device to the allowlisted services below:
   - **`https://fintable.io`** — Public US stock and ETF historical bars and ticker quote lookups (stock symbols only). Until you add a portfolio, this includes the ten stocks of the default portfolio.
   - **`https://finnhub.io` & `wss://ws.finnhub.io`** — Optional live US stock quotes when you supply your own Finnhub API key.
   - **`https://ndcdyn.interactivebrokers.com`** — Optional read-only Interactive Brokers Flex Web Service portfolio sync when you supply your own Flex token and query ID.
   - **`wss://api.deepgram.com`** — Optional live speech-to-text transcription when you supply your own Deepgram API key and actively record a voice command.
   - **`https://www.tradingview.com` & `https://github.com`** — External chart or support links opened only when you tap them.

## 3. API Keys and Credentials

Any optional third-party credentials you enter (IBKR Flex token, Finnhub API key, or Deepgram API key) are held **in memory only** for the active session, are never written to any storage, and are sent only to their respective provider.

## 4. Contact

For privacy questions or issues, open an issue at: https://github.com/skytuhua-org/Sightline-G2/issues
