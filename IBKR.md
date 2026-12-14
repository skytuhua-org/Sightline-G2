# Sightline G2 · Interactive Brokers

## Phone-only IBKR snapshots

**Portfolio → Sync from IBKR Flex** requests a dated, read-only snapshot. You can refresh it without a running desktop. Prices and balances reflect the report date. For estimated US stock values see [Optional live US stock prices](README.md#optional-live-us-stock-prices).

1. In IBKR Client Portal, open **Performance & Reports → Flex Queries**. Create an [Activity Flex Query](https://www.interactivebrokers.com/docs/web-api/flex-web-service/client-portal-configuration/create-a-flex-query) for one account. Choose XML, last business day, YYYYMMDD dates and no thousands separators.
2. Under Account Information include Base Currency. Under Equity Summary in Base include Report Date, Total and Cash. Under Open Positions choose Summary and include Report Date, Level of Detail, Symbol, Currency, Asset Category, Position, Mark Price, Position Value, Cost Basis Price, FIFO P&L Unrealized, Listing Exchange and Description. Skip personal details, tax identifiers and account numbers.
3. Save the query. Use its info icon to get the Query ID. [Enable Flex Web Service](https://www.interactivebrokers.com/docs/web-api/flex-web-service/client-portal-configuration/enable-and-create-access-token) and generate a short-lived token. Treat it as a secret. Never share it or enter your IBKR password in Sightline.
4. In the standalone app enter both numbers and tap **Fetch snapshot**. Check the statement date before using the figures. Each refresh needs the token again. A successful fetch replaces the locally saved portfolio. **Clear statement** removes the saved snapshot.
5. Some webviews block direct requests to IBKR. Sightline probes the endpoint without a token first. If blocked, run the query in Client Portal, save the XML in Files and use **Import IBKR statement**. The same import button accepts Activity Statement CSVs.

The [Flex Web Service](https://www.interactivebrokers.com/docs/web-api/flex-web-service/introduction) requires the token in HTTPS request URLs. Sightline contacts only IBKR for these requests, disables redirects and caching, and does not persist the token. Avoid sharing network logs. If exposed, revoke the token in Client Portal. Opening a public chart or movers can send eligible symbols to the price provider.
