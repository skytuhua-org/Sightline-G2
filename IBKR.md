# Sightline G2 · Interactive Brokers

## Phone-only IBKR snapshots

**Portfolio → Sync from IBKR Flex** requests a dated, read-only snapshot. You can refresh it without a running desktop. Prices and balances reflect the report date. For live portfolio access use the paired Gateway setup below.

1. In IBKR Client Portal, open **Performance & Reports → Flex Queries**. Create an [Activity Flex Query](https://www.interactivebrokers.com/docs/web-api/flex-web-service/client-portal-configuration/create-a-flex-query) for one account. Choose XML, last business day, YYYYMMDD dates and no thousands separators.
2. Under Account Information include Base Currency. Under Equity Summary in Base include Report Date, Total and Cash. Under Open Positions choose Summary and include Report Date, Level of Detail, Symbol, Currency, Asset Category, Position, Mark Price, Position Value, Cost Basis Price, FIFO P&L Unrealized, Listing Exchange and Description. Skip personal details, tax identifiers and account numbers.
3. Save the query. Use its info icon to get the Query ID. [Enable Flex Web Service](https://www.interactivebrokers.com/docs/web-api/flex-web-service/client-portal-configuration/enable-and-create-access-token) and generate a short-lived token. Treat it as a secret. Never share it or enter your IBKR password in Sightline.
4. In the standalone app enter both numbers and tap **Fetch snapshot**. Check the statement date before using the figures. Each refresh needs the token again. A successful fetch replaces the locally saved portfolio. **Clear statement** removes the saved snapshot.
5. Some webviews block direct requests to IBKR. Sightline probes the endpoint without a token first. If blocked, run the query in Client Portal, save the XML in Files and use **Import IBKR statement**. The same import button accepts Activity Statement CSVs.

The [Flex Web Service](https://www.interactivebrokers.com/docs/web-api/flex-web-service/introduction) requires the token in HTTPS request URLs. Sightline contacts only IBKR for these requests, disables redirects and caching, and does not persist the token. Avoid sharing network logs. If exposed, revoke the token in Client Portal. Opening a public chart or movers can send eligible symbols to the price provider.

IBKR [excludes individual accounts from OAuth 2.0](https://www.interactivebrokers.com/docs/web-api/authentication/oauth-2/register). A hosted sign-in for other users requires [third-party OAuth 1.0a approval](https://www.interactivebrokers.com/docs/web-api/authentication/oauth-1a/third-party-oauth/registration-process), server-side keys and a registered callback. Sightline has no such registration configured.

## Live desktop connection

The Node 24 backend uses an existing IBKR Client Portal Gateway brokerage session on the same computer. It makes read-only HTTPS requests for accounts, balances, P&L, positions, contract IDs and historical prices. Sign in directly through IBKR.

## Local setup

1. Use an existing eligible IBKR account with API market data access. Install Java and extract IBKR’s Client Portal Gateway. Keep it local on HTTPS port 5000. [IBKR setup and session initialization](https://www.interactivebrokers.com/docs/web-api/authentication/cpgw/installation-authentication)
2. Configure a trusted certificate valid for `localhost`. The default gateway certificate may fail validation. See below if needed. [IBKR certificate FAQ](https://www.interactivebrokers.com/docs/web-api/authentication/cpgw/client-portal-gateway-faq)
3. From the gateway folder run `bin\run.bat root\conf.yaml` on Windows or `bin/run.sh root/conf.yaml` on macOS/Linux. Keep the terminal open. In a browser on that computer, sign in at https://localhost:5000 and complete IBKR’s brokerage session initialization if required. Repeat when the session expires.
4. Start Sightline in a second terminal from the extracted app folder with `node start.mjs --open`. If using a private CA or a self-signed localhost certificate, set `NODE_EXTRA_CA_CERTS` to its public PEM file **before** launching Node.

Windows PowerShell

```powershell
$env:NODE_EXTRA_CA_CERTS = 'C:\path\to\gateway-public.pem'
node start.mjs --open
```

macOS/Linux

```sh
NODE_EXTRA_CA_CERTS=/path/to/gateway-public.pem node start.mjs --open
```

### If the gateway needs a localhost certificate

With a JDK installed, stop the gateway and run these commands inside its `root` directory. Use the same local keystore password at both key and keystore prompts.

```sh
keytool -genkeypair -alias localhost -keystore sightline.jks -storetype JKS -keyalg RSA -keysize 2048 -validity 365 -dname "CN=localhost" -ext "SAN=dns:localhost,ip:127.0.0.1"
keytool -exportcert -rfc -alias localhost -keystore sightline.jks -file gateway-public.pem
```

Set `sslCert` to `sightline.jks` and `sslPwd` to the local keystore password in the gateway’s `root/conf.yaml`. Keep the keystore and configuration private. Trust the exported public certificate in the login browser and use that PEM in step 4. Restart the gateway. Renew the certificate before expiry.

## Check the connection

Open Portfolio on the computer. Verify the last four characters of the selected account, currency, net liquidation and a holding against IBKR. Enable Share portfolio, scan the QR code with Even Hub and tap Refresh on the phone. Confirm that the same account and amounts appear. Tap Chart for a stock and check the symbol and price on G2.

Daily P&L may take a second request and may only be available for the account selected in the Gateway. A dash means the field was unavailable. If the Gateway session expires, sign in again on the computer, then tap Refresh. For a certificate error, verify that the certificate covers localhost and that Node was launched with the correct public PEM. [IBKR P&L](https://www.interactivebrokers.com/docs/web-api/api-reference/trading/trading-accounts/get-pnl)

## Chart data

The provider requests regular-session trades at 1m, 5m, 15m, 1h, 4h and 1D. When the market closes, the last available bars keep their timestamps. IBKR may supply delayed or frozen data. Check existing API permissions and the Market Data API agreement if history is unavailable.

For integration, import `ibkrSymbols` and `ibkrHistory` from `./ibkr.mjs` in the local backend. Call `await ibkrHistory('SPY', 15)` with an exact listed ticker and numeric minutes. The result contains 2–48 OHLC bars in ascending Unix seconds. `delayed` is true for D/Y, false for R/Z, and null for unknown availability. Frozen bars can be old even when the delay flag is false. Run `node --test tests/ibkr.test.mjs` offline.

[Contract lookup](https://www.interactivebrokers.com/docs/web-api/v1/endpoints/contract/security-stocks-by-symbol) · [Historical bars](https://www.interactivebrokers.com/docs/web-api/v1/endpoints/market-data/historical-market-data) · [Availability codes](https://www.interactivebrokers.com/docs/web-api/v1/endpoints/market-data/market-data-availability)
