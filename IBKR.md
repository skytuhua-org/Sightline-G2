# Sightline G2 · Interactive Brokers

Sightline supports Interactive Brokers most deeply, in two ways:

- **Activity Statement CSV** — a manual export you import once per update. Richest output: balances, NAV, realized and unrealized P&L.
- **Flex Web Service sync** — a phone-only, read-only snapshot you can refresh without a desktop or a manual download.

Both are read-only reports. Sightline never takes your IBKR password, never trades, and cannot access your account beyond the report you provide.

## Activity Statement CSV

1. In IBKR Mobile or Client Portal, generate an **English, single-account** Activity Statement as CSV. Include these sections: **Net Asset Value**, **Open Positions** (Summary level), **Financial Instrument Information** and **Realized & Unrealized Performance Summary**. [IBKR Mobile statements](https://www.ibkrguides.com/iphone/statements.htm)
2. In Sightline on your phone, choose **Portfolio → Import portfolio file** and pick the CSV, or paste its text under **Paste CSV text**.
3. The portfolio reflects the statement period. Position summaries are required — if your export contains only lot-level rows the import fails with an explanation. Import a newer statement to update quantities and cost basis.

Financial Instrument Information supplies each stock's listing exchange, which decides which positions get charts and quotes. Statements in a non-USD base currency import fine, but account-level live estimates require a USD account.

## Phone-only IBKR snapshots

**Portfolio → Sync from IBKR Flex** requests a dated, read-only snapshot you can refresh without a running desktop. Prices and balances reflect the report date. For estimated intraday values on top of a snapshot see [Optional live US stock prices](README.md#optional-live-us-stock-prices).

1. In IBKR Client Portal, open **Performance & Reports → Flex Queries**. Create an [Activity Flex Query](https://www.interactivebrokers.com/docs/web-api/flex-web-service/client-portal-configuration/create-a-flex-query) for one account. Choose XML, last business day, YYYYMMDD dates and no thousands separators.
2. Under **Account Information** include Base Currency. Under **Equity Summary in Base** include Report Date, Total and Cash. Under **Open Positions** choose Summary and include Report Date, Level of Detail, Symbol, Currency, Asset Category, Position, Mark Price, Position Value, Cost Basis Price, FIFO P&L Unrealized, Listing Exchange and Description. Skip personal details, tax identifiers and account numbers — Sightline does not need them.
3. Save the query and use its info icon to get the Query ID. [Enable Flex Web Service](https://www.interactivebrokers.com/docs/web-api/flex-web-service/client-portal-configuration/enable-and-create-access-token) and generate a token, choosing the shortest practical lifetime. Treat it as a secret: never share it, and never enter your IBKR password in Sightline.
4. In Sightline, enter the Query ID and token and tap **Fetch snapshot**. The token is not saved — each refresh needs it again. A successful sync replaces the current portfolio on this device; like any import it is saved on this phone unless you uncheck **Remember portfolio on this device**. **Clear portfolio** removes it.
5. Some webviews block direct requests to IBKR. Sightline probes the endpoint without a token first and tells you before anything secret is sent. If blocked, run the query in Client Portal, save the XML in Files and use **Import portfolio file** — the same import accepts Flex XML and Activity Statement CSVs.

## Security notes

The [Flex Web Service](https://www.interactivebrokers.com/docs/web-api/flex-web-service/introduction) requires the token in HTTPS request URLs. For these requests Sightline contacts only IBKR (`ndcdyn.interactivebrokers.com`), disables redirects, caching, credentials and referrer leakage, and never persists the token. Because request URLs carry the token, avoid sharing network logs or screen recordings of a sync. If a token is exposed, revoke it in Client Portal and generate a new one.

Opening a chart, overview or movers afterwards can send eligible stock symbols — never the token or your balances — to the price providers. See the [privacy and data-flow table](README.md#privacy-and-data-flow).
