import test from 'node:test'
import assert from 'node:assert/strict'
import {
  UnknownBrokerCsvError,
  csvColumnHeaders,
  parseBrokerCsv,
  parseMappedPositionsCsv
} from '../src/brokers.ts'
import { looksOptionSymbol } from '../src/brokers/shared.ts'

function thrown(fn) {
  try { fn() } catch (error) { return error }
  throw Error('Expected the input to throw.')
}

function assertEstimated(portfolio, broker) {
  assert.equal(portfolio.source?.broker, broker)
  assert.equal(portfolio.source?.kind, 'transactions')
  assert.equal(portfolio.source?.estimated, true)
  assert.match(portfolio.source?.label ?? '', new RegExp('^' + broker + ' trade history estimate', 'i'))
  assert.equal(portfolio.net, null)
  assert.equal(portfolio.daily, null)
  assert.equal(portfolio.unrealized, null)
  assert.equal(portfolio.realized, null)
  assert.equal(portfolio.cash, null)
  assert.equal(portfolio.buyingPower, null)
  assert.equal(portfolio.available, null)
  assert.equal(portfolio.excess, null)
  assert.equal(portfolio.margin, null)
  for (const row of portfolio.holdings) {
    assert.equal(row.price, null)
    assert.equal(row.value, null)
    assert.equal(row.unrealized, null)
    assert.equal(row.realized, null)
  }
}

const manualText = `Ticker,Shares Held,Last,Market worth,Average cost,Security name,CCY
BRK-B,"+1,250.5","+$180.25","$225,402.63","$175.50",Berkshire Hathaway,USD`

test('manual column mapping uses exact user columns and normalizes conservative number forms', () => {
  assert.deepEqual(csvColumnHeaders(manualText), ['Ticker', 'Shares Held', 'Last', 'Market worth', 'Average cost', 'Security name', 'CCY'])
  const portfolio = parseMappedPositionsCsv(manualText, {
    symbol: 'Ticker', quantity: 'Shares Held', price: 'Last', value: 'Market worth',
    average: 'Average cost', name: 'Security name', currency: 'CCY'
  })
  assert.equal(portfolio.source?.broker, 'manual')
  assert.equal(portfolio.source?.kind, 'positions')
  assert.equal(portfolio.holdings.length, 1)
  const row = portfolio.holdings[0]
  assert.equal(row.symbol, 'BRK B')
  assert.equal(row.quantity, 1250.5)
  assert.equal(row.price, 180.25)
  assert.equal(row.value, 225402.63)
  assert.equal(row.average, 175.5)
  assert.equal(row.name, 'Berkshire Hathaway')
  assert.equal(row.currency, 'USD')
  assert.equal(row.usListing, true)
  assert.equal(portfolio.net, null)
  assert.equal(portfolio.cash, null)
})

test('manual mapping validates required fields, column existence and numeric content', () => {
  assert.throws(() => parseMappedPositionsCsv(manualText, { symbol: 'Ticker' }), /quantity/i)
  assert.throws(() => parseMappedPositionsCsv(manualText, { symbol: 'Missing', quantity: 'Shares Held' }), /symbol column/i)
  assert.throws(() => parseMappedPositionsCsv(manualText, { symbol: 'Ticker', quantity: 'Shares Held', price: 'Missing' }), /price column/i)
  assert.throws(() => parseMappedPositionsCsv(manualText.replace('+$180.25', '$18O.25'), {
    symbol: 'Ticker', quantity: 'Shares Held', price: 'Last'
  }), /invalid numeric/i)
})

test('manual mapping uses the detected header row after a simple preamble', () => {
  const text = `My exported positions\nTicker,Shares Held,Last\nAAPL,10,$100.00`
  const portfolio = parseMappedPositionsCsv(text, { symbol: 'Ticker', quantity: 'Shares Held', price: 'Last' })
  assert.equal(portfolio.holdings[0].symbol, 'AAPL')
  assert.equal(portfolio.holdings[0].price, 100)
})

test('unknown flat CSVs throw the documented error exposing column headers', () => {
  const error = thrown(() => parseBrokerCsv('Foo,Bar\n1,2'))
  assert.ok(error instanceof UnknownBrokerCsvError)
  assert.deepEqual(error.headers, ['Foo', 'Bar'])
  assert.match(error.message, /unrecognized|unknown/i)

  const almostRobinhood = 'Activity Date,Process Date,Settle Date,Instrument,Description,Quantity,Price,Amount\n3/1/2024,3/1/2024,3/5/2024,AAPL,Apple,1,$100,$100'
  const strictError = thrown(() => parseBrokerCsv(almostRobinhood))
  assert.ok(strictError instanceof UnknownBrokerCsvError)
  assert.deepEqual(strictError.headers[0], 'Activity Date')
})

test('malformed CSV and malformed position rows fail clearly instead of producing partial data', () => {
  assert.throws(() => parseBrokerCsv('Symbol,Quantity\n"AAPL,10'), /csv/i)
  assert.throws(() => parseBrokerCsv('Symbol,Quantity\nAAPL,abc'), /invalid numeric/i)
  assert.throws(() => parseBrokerCsv('Symbol,Quantity\nAAPL,'), /quantity/i)
  assert.throws(() => parseBrokerCsv('Symbol,Quantity\n,10'), /symbol/i)
  assert.throws(() => parseBrokerCsv('Symbol,Quantity\nAAPL,-1'), /negative|short/i)
})

const fidelityPositions = `Account Number,Account Name,Symbol,Description,Quantity,Last Price,Last Price Change,Current Value,Total Gain/Loss Dollar,Percent Of Account,Cost Basis Total,Cost Basis Per Share,Type
Z123,Individual,AAPL,APPLE INC,10.5,$190.50,+$1.20,"$2,000.25","($50.00)",50%,"$1,500.00",$150.00,Cash
Z123,Individual,BRK.B,BERKSHIRE HATHAWAY,2,+$300.00,$0.00,$600.00,$100.00,20%,$500.00,$250.00,Cash
Z123,Individual,SPAXX**,FIDELITY GOVERNMENT MONEY MARKET,6000.00,$1.00,$0.00,$6,000.00,--,20%,--,--,Cash
Z123,Individual,Pending Activity,,,,,$250.00,,,,,
Z123,Individual,,Account Total,,,,$25050.00,,,$15000.00,,
,
"The data and information in this spreadsheet is for informational purposes only and is not intended as tax advice."
"Date downloaded 07/07/2026 9:12 PM ET"`

test('Fidelity positions are detected fuzzily, normalized and stripped of cash, totals and footers', () => {
  const portfolio = parseBrokerCsv(fidelityPositions)
  assert.equal(portfolio.source?.broker, 'fidelity')
  assert.equal(portfolio.source?.kind, 'positions')
  assert.equal(portfolio.currency, 'USD')
  assert.equal(portfolio.holdings.length, 2)
  const [apple, berkshire] = portfolio.holdings
  assert.equal(apple.symbol, 'AAPL')
  assert.equal(apple.name, 'APPLE INC')
  assert.equal(apple.quantity, 10.5)
  assert.equal(apple.price, 190.5)
  assert.equal(apple.value, 2000.25)
  assert.equal(apple.average, 150)
  assert.equal(apple.unrealized, -50)
  assert.equal(apple.currency, 'USD')
  assert.equal(apple.usListing, true)
  assert.equal(berkshire.symbol, 'BRK B')
  assert.equal(berkshire.average, 250)
  assert.equal(berkshire.usListing, true)

  const fuzzy = fidelityPositions
    .replace('Account Number', ' account number ')
    .replace('Account Name', 'ACCOUNT NAME')
    .replace('Cost Basis Per Share', 'Average Cost Basis')
  assert.equal(parseBrokerCsv(fuzzy).holdings.length, 2)
})

test('Fidelity positions reject multiple accounts instead of mixing them', () => {
  const mixed = fidelityPositions.replace(
    'Z123,Individual,SPAXX**',
    'Z999,Roth IRA,MSFT,MICROSOFT,1,$400,$0,$400,$0,1%,$300,$300,Cash\nZ123,Individual,SPAXX**'
  )
  assert.throws(() => parseBrokerCsv(mixed), /one account|multiple accounts/i)
})

const schwabPositions = `"Positions for account Individual ...789 as of 09:12 PM ET, 07/07/2026"
""
"Symbol","Description","Qty (Quantity)","Price","Mkt Val (Market Value)","Cost Basis","Gain/Loss $","Security Type"
"MSFT","MICROSOFT CORP","5","$400.00","$2,000.00","$1,750.00","$250.00","Equity"
"SWVXX","SCHWAB VALUE ADVANTAGE MONEY FUND","1000","$1.00","$1,000.00","$1,000.00","$0.00","Cash and Money Market"
"Cash & Cash Investments","--","--","--","$1,200.00","--","--","Cash"
"Account Total","--","--","--","$3,200.00","$1,750.00","--","--"`

test('Schwab positions detect title/header variants, leave ambiguous cost null and skip cash/total rows', () => {
  const portfolio = parseBrokerCsv(schwabPositions)
  assert.equal(portfolio.source?.broker, 'schwab')
  assert.equal(portfolio.source?.kind, 'positions')
  assert.equal(portfolio.currency, 'USD')
  assert.equal(portfolio.holdings.length, 1)
  const row = portfolio.holdings[0]
  assert.equal(row.symbol, 'MSFT')
  assert.equal(row.quantity, 5)
  assert.equal(row.price, 400)
  assert.equal(row.value, 2000)
  assert.equal(row.average, null)
  assert.equal(row.unrealized, 250)
  assert.equal(row.usListing, true)

  const variant = schwabPositions.replace('Qty (Quantity)', 'Quantity').replace('Mkt Val (Market Value)', 'Market Value')
  assert.equal(parseBrokerCsv(variant).holdings[0].quantity, 5)
  assert.ok(csvColumnHeaders(schwabPositions).includes('Qty (Quantity)'))
})

test('Schwab positions reject multiple account sections', () => {
  const second = '\n"Positions for account Roth IRA ...321 as of 09:12 PM ET, 07/07/2026"\n"Symbol","Description","Qty (Quantity)","Price","Mkt Val (Market Value)","Cost Basis","Security Type"\n"VTI","VANGUARD","1","$200.00","$200.00","$150.00","ETF"'
  assert.throws(() => parseBrokerCsv(schwabPositions + second), /one account|multiple accounts/i)
})

test('generic positions adapters cover common broker header synonyms', () => {
  const cases = [
    ['etrade', `Symbol,Last Price $,Change $,Change %,Quantity,Price Paid $,Day's Gain $,Total Gain $,Total Gain %,Value $
VTIP,46.94,0,0,100.25,45.10,0,25,0,"4,703.74"`, 'VTIP', 100.25, 46.94, 4703.74, 45.1, ''],
    ['vanguard', `Account Number,Investment Name,Symbol,Shares,Share Price,Total Value
12345678,Vanguard Total Stock Market Index Fund,VTSAX,3.5,100,350`, 'VTSAX', 3.5, 100, 350, null, ''],
    ['merrill', `Symbol,Description,Quantity,Current Price,Market Value,Cost Basis
AAPL,APPLE INC,10,100,"1,000",800`, 'AAPL', 10, 100, 1000, null, ''],
    ['tastytrade', `Symbol,Description,Qty,Mark Price,Mark Value,Average Cost,Currency
NVDA,NVIDIA,2,50,100,40,USD`, 'NVDA', 2, 50, 100, 40, 'USD'],
    ['tradestation', `Symbol,Description,Shares,Last,Market Value,Avg Cost,Currency
MSFT,MICROSOFT,4,100,400,90,USD`, 'MSFT', 4, 100, 400, 90, 'USD'],
    ['moomoo', `Symbol,Name,Quantity,Latest Price,Market Value,Cost Price,Currency
SOFI,SoFi Technologies,8,25,200,20,USD`, 'SOFI', 8, 25, 200, 20, 'USD']
  ]
  for (const [label, csv, symbol, quantity, price, value, average, currency] of cases) {
    const row = parseBrokerCsv(csv).holdings[0]
    assert.equal(row.symbol, symbol, label)
    assert.equal(row.quantity, quantity, label)
    assert.equal(row.price, price, label)
    assert.equal(row.value, value, label)
    assert.equal(row.average, average, label)
    assert.equal(row.currency, currency, label)
  }
})

test('generic positions support symbol plus quantity alone, null placeholders and skip rows', () => {
  const sparse = parseBrokerCsv('Symbol,Quantity\nAAPL,10').holdings[0]
  assert.equal(sparse.quantity, 10)
  assert.equal(sparse.price, null)
  assert.equal(sparse.value, null)
  assert.equal(sparse.average, null)

  const placeholders = parseBrokerCsv(`Symbol,Description,Quantity,Price,Market Value,Cost Basis
MSFT,MICROSOFT,10,--,N/A,Incomplete
CASH,Cash,,,,,
TOTAL,Total,,,,,
Generated at Feb 13 2026 04:33 PM ET`).holdings
  assert.equal(placeholders.length, 1)
  assert.equal(placeholders[0].symbol, 'MSFT')
  assert.equal(placeholders[0].price, null)
  assert.equal(placeholders[0].value, null)
  assert.equal(placeholders[0].average, null)
})

test('generic positions exclude option rows visibly instead of treating them as stock', () => {
  const csv = `Symbol,Description,Quantity,Price,Market Value,Security Type
MSFT,MICROSOFT,10,100,1000,Equity
MSFT 260116C00400000,MSFT JAN 16 2026 400 CALL,1,5,500,Option`
  const portfolio = parseBrokerCsv(csv)
  assert.equal(portfolio.holdings.length, 1)
  assert.equal(portfolio.holdings[0].symbol, 'MSFT')
  assert.match(portfolio.source?.label ?? '', /unsupported rows skipped/i)
})

test('a recognized cash-only positions export returns an empty portfolio without inventing cash', () => {
  const csv = `Symbol,Description,Quantity,Price,Market Value,Security Type
SWVXX,SCHWAB VALUE ADVANTAGE MONEY FUND,1000,1,1000,Cash and Money Market`
  const portfolio = parseBrokerCsv(csv)
  assert.equal(portfolio.source?.kind, 'positions')
  assert.deepEqual(portfolio.holdings, [])
  assert.equal(portfolio.cash, null)
  assert.equal(portfolio.net, null)
})

test('generic positions reject mixed account exports', () => {
  const mixed = `Account Number,Investment Name,Symbol,Shares,Share Price,Total Value
111,Vanguard fund,VTSAX,1,100,100
222,Vanguard fund,VTIAX,1,50,50`
  assert.throws(() => parseBrokerCsv(mixed), /one account|multiple accounts/i)
})

const robinhoodTrades = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
4/1/2024,4/1/2024,4/3/2024,AAPL,Apple Inc,Sell,5,$150.00,$750.00
3/15/2024,3/15/2024,3/19/2024,AAPL,Apple Inc,Buy,10,$120.00,"($1,200.00)"
3/1/2024,3/1/2024,3/5/2024,AAPL,Apple Inc,Buy,10,$100.00,"($1,000.00)"
3/2/2024,3/2/2024,3/2/2024,AAPL,Cash dividend,CDIV,,,$5.00`

test('Robinhood activity is sniffed strictly and reconstructs weighted cost in ascending order', () => {
  const portfolio = parseBrokerCsv(robinhoodTrades)
  assertEstimated(portfolio, 'Robinhood')
  assert.equal(portfolio.holdings.length, 1)
  const row = portfolio.holdings[0]
  assert.equal(row.symbol, 'AAPL')
  assert.equal(row.name, 'Apple Inc')
  assert.equal(row.quantity, 15)
  assert.equal(row.average, 110)
  assert.equal(row.currency, 'USD')
  assert.equal(row.usListing, true)
})

test('twelve-hour execution times sort across the noon boundary', () => {
  const robinhood = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
01/02/2024 1:00 PM,01/02/2024,01/04/2024,AAPL,APPLE INC,Sell,5,110,550
01/02/2024 9:00 AM,01/02/2024,01/04/2024,AAPL,APPLE INC,Buy,10,100,-1000`
  const portfolio = parseBrokerCsv(robinhood)
  assert.equal(portfolio.holdings[0].quantity, 5)
  assert.equal(portfolio.holdings[0].average, 100)
})

test('malformed trade dates with trailing junk fail instead of being partially parsed', () => {
  const robinhood = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
01/02/2024junk,01/02/2024,01/04/2024,AAPL,APPLE INC,Buy,10,100,-1000`
  assert.throws(() => parseBrokerCsv(robinhood), /unrecognized trade date/i)
})

test('negative executed trade prices are rejected instead of silently flipping sign', () => {
  const robinhood = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
01/02/2024,01/02/2024,01/04/2024,AAPL,APPLE INC,Buy,10,-100,-1000`
  assert.throws(() => parseBrokerCsv(robinhood), /positive price/i)
})

test('mixed buys and sells at the same execution timestamp reject ambiguous ordering', () => {
  const robinhood = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
01/02/2024,01/02/2024,01/04/2024,AAPL,APPLE INC,Sell,5,110,550
01/02/2024,01/02/2024,01/04/2024,AAPL,APPLE INC,Buy,10,100,-1000`
  assert.throws(() => parseBrokerCsv(robinhood), /order|intraday|timestamp/i)
})

test('transaction reconstruction rejects sell-before-buy and unsupported corporate actions', () => {
  const sellFirst = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
4/1/2024,4/1/2024,4/3/2024,AAPL,Apple Inc,Sell,5,$150.00,$750.00`
  assert.throws(() => parseBrokerCsv(sellFirst), /incomplete history|short|exceeds/i)

  const split = robinhoodTrades + '\n4/3/2024,4/3/2024,4/3/2024,AAPL,Stock split,SPL,15,,'
  assert.throws(() => parseBrokerCsv(split), /unsupported|corporate action/i)
})

test('unsupported option rows are excluded visibly in the transaction source label', () => {
  const withOption = robinhoodTrades + '\n4/4/2024,4/4/2024,4/5/2024,AAPL,AAPL 06/21/2024 Call $150.00,BTO,1,$2.00,"($200.00)"'
  const portfolio = parseBrokerCsv(withOption)
  assert.equal(portfolio.holdings.length, 1)
  assert.equal(portfolio.holdings[0].symbol, 'AAPL')
  assert.match(portfolio.source?.label ?? '', /unsupported rows skipped/i)
})

test('Webull orders use filled quantity and average fill price while skipping unfilled orders', () => {
  const webull = `Name,Symbol,Side,Status,Filled,Total Qty,Price,Avg Price,Time-in-Force,Placed Time,Filled Time
Apple Inc,AAPL,Buy,Partially Filled,25,60,@12.40,@12.39,GTC,2026/06/09 09:59:00,2026/06/09 10:00:00
Apple Inc,AAPL,Buy,Cancelled,0,60,@12.40,,GTC,2026/06/09 10:01:00,`
  const portfolio = parseBrokerCsv(webull)
  assertEstimated(portfolio, 'Webull')
  assert.equal(portfolio.holdings[0].quantity, 25)
  assert.equal(portfolio.holdings[0].average, 12.39)
})

test('tastytrade transactions accept only equity trade rows for reconstruction', () => {
  const tasty = `Date,Type,Sub Type,Action,Symbol,Instrument Type,Description,Value,Quantity,Average Price,Commissions,Fees,Multiplier,Root Symbol,Underlying Symbol,Expiration Date,Strike Price,Call or Put,Order #,Currency
2026-12-21T10:00:00-0500,Trade,Buy to Open,BUY_TO_OPEN,NVDA,Equity,NVIDIA,-1205.00,10,-120.50,0.00,-0.01,,NVDA,NVDA,,,,123,USD
2026-12-22T00:00:00-0500,Money Movement,Credit Interest,,,,Interest,0.35,0,0.35,0.00,0.00,,,,,,,,USD`
  const portfolio = parseBrokerCsv(tasty)
  assertEstimated(portfolio, 'tastytrade')
  assert.equal(portfolio.holdings[0].symbol, 'NVDA')
  assert.equal(portfolio.holdings[0].quantity, 10)
  assert.equal(portfolio.holdings[0].average, 120.5)
  assert.equal(portfolio.holdings[0].currency, 'USD')
})

test('tastytrade ISO offsets participate in execution ordering across daylight-saving changes', () => {
  const tasty = `Date,Type,Sub Type,Action,Symbol,Instrument Type,Description,Value,Quantity,Average Price,Commissions,Fees,Multiplier,Root Symbol,Underlying Symbol,Expiration Date,Strike Price,Call or Put,Order #,Currency
2026-11-01T01:15:00-0500,Trade,Sell to Close,SELL_TO_CLOSE,NVDA,Equity,NVIDIA,550.00,5,110.00,0.00,-0.01,,NVDA,NVDA,,,,124,USD
2026-11-01T01:30:00-0400,Trade,Buy to Open,BUY_TO_OPEN,NVDA,Equity,NVIDIA,-1000.00,10,-100.00,0.00,-0.01,,NVDA,NVDA,,,,123,USD`
  const portfolio = parseBrokerCsv(tasty)
  assert.equal(portfolio.holdings[0].quantity, 5)
  assert.equal(portfolio.holdings[0].average, 100)
})

test('Firstrade strict history handles signed sell quantities conservatively', () => {
  const firstrade = `Symbol,Quantity,Price,Action,Description,TradeDate,SettledDate,Interest,Amount,Commission,Fee,CUSIP,RecordType
TSLA        ,2.00,1133.10,BUY,TESLA INC COMMON STOCK,2026-11-23,2026-11-26,0.00,-2266.20,0.00,0.00,88160R101,Trade
TSLA        ,-1.00,1200.00,SELL,TESLA INC COMMON STOCK,2026-11-24,2026-11-27,0.00,1200.00,0.00,0.01,88160R101,Trade`
  const portfolio = parseBrokerCsv(firstrade)
  assertEstimated(portfolio, 'Firstrade')
  assert.equal(portfolio.holdings[0].quantity, 1)
  assert.equal(portfolio.holdings[0].average, 1133.1)
})

test('Moomoo fill history forward-fills order context for continuation fill rows', () => {
  const moomoo = `Side,Symbol,Name,Status,Filled@Avg Price,Fill Qty,Fill Price,Fill Time,Currency
Buy,SOFI,SoFi Technologies,Filled,200@26.48,120,26.48,"Sep 2, 2026 09:41:30 ET",USD
,,,,,80,26.48,"Sep 2, 2026 09:41:31 ET",`
  const portfolio = parseBrokerCsv(moomoo)
  assertEstimated(portfolio, 'Moomoo')
  assert.equal(portfolio.holdings[0].symbol, 'SOFI')
  assert.equal(portfolio.holdings[0].quantity, 200)
  assert.equal(portfolio.holdings[0].average, 26.48)
})

test('Questrade activity uses explicit currency and rejects mixed account numbers', () => {
  const questrade = `Transaction Date,Settlement Date,Action,Symbol,Description,Quantity,Price,Gross Amount,Commission,Net Amount,Currency,Account #,Activity Type,Account Type
2026-01-02,2026-01-04,Buy,RY,ROYAL BANK,10,95.00,950.00,-5.00,-955.00,CAD,123,Trades,TFSA
2026-01-03,2026-01-05,Sell,RY,ROYAL BANK,-4,96.00,-384.00,-5.00,379.00,CAD,123,Trades,TFSA`
  const portfolio = parseBrokerCsv(questrade)
  assertEstimated(portfolio, 'Questrade')
  assert.equal(portfolio.holdings[0].quantity, 6)
  assert.equal(portfolio.holdings[0].average, 95)
  assert.equal(portfolio.holdings[0].currency, 'CAD')
  assert.notEqual(portfolio.holdings[0].usListing, true)
  assert.throws(() => parseBrokerCsv(questrade.replace('CAD,123,Trades,TFSA\n', 'CAD,456,Trades,TFSA\n')), /one account|multiple accounts/i)
})

test('Fidelity transactions skip cash activity, reject mixed accounts and reconstruct buys', () => {
  const fidelity = `Run Date,Account,Action,Symbol,Description,Type,Price ($),Quantity,Commission ($),Fees ($),Accrued Interest ($),Amount ($),Settlement Date
03/11/2026,Brokerage (X1),YOU BOUGHT SPAXX (Cash),SPAXX**,HELD IN MONEY MARKET,Cash,1.00,1000,,,,-1000.00,03/13/2026
03/12/2026,Brokerage (X1),YOU BOUGHT APPLE INC (AAPL) (Cash),AAPL,APPLE INC,Cash,100.00,2.5,,,,-250.00,03/14/2026
03/13/2026,Brokerage (X1),DIVIDEND RECEIVED APPLE INC (Cash),AAPL,APPLE INC,Cash,,,,,,5.00,`
  const portfolio = parseBrokerCsv(fidelity)
  assertEstimated(portfolio, 'Fidelity')
  assert.equal(portfolio.holdings.length, 1)
  assert.equal(portfolio.holdings[0].quantity, 2.5)
  assert.equal(portfolio.holdings[0].average, 100)

  const mixed = fidelity + '\n03/14/2026,Roth (X2),YOU BOUGHT APPLE INC (AAPL) (Cash),AAPL,APPLE INC,Cash,100.00,1,,,,-100.00,03/16/2026'
  assert.throws(() => parseBrokerCsv(mixed), /one account|multiple accounts/i)
})

test('Schwab transactions handle preamble, total rows and non-trade activity', () => {
  const schwab = `"Transactions for account Individual ...789 as of 09/27/2026 02:03:53 AM ET"
Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount
10/01/2026,Buy,SCHW,SCHWAB CORP,10,$50.00,$0.00,"($500.00)"
10/02/2026,Cash Dividend,SCHW,SCHWAB CORP,,,,$5.00
Transactions Total,,,,,,,"($495.00)"`
  assert.deepEqual(csvColumnHeaders(schwab), ['Date', 'Action', 'Symbol', 'Description', 'Quantity', 'Price', 'Fees & Comm', 'Amount'])
  const portfolio = parseBrokerCsv(schwab)
  assertEstimated(portfolio, 'Schwab')
  assert.equal(portfolio.holdings[0].quantity, 10)
  assert.equal(portfolio.holdings[0].average, 50)
})

test('numeric normalization rejects percent signs, repeated signs and garbage in quantities and money', () => {
  assert.throws(() => parseBrokerCsv('Symbol,Quantity,Price\nAAPL,10,2.5%'), /invalid numeric/i)
  assert.throws(() => parseBrokerCsv('Symbol,Quantity\nAAPL,5%'), /invalid numeric/i)
  const robinhoodPercentPrice = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
01/02/2024,01/02/2024,01/04/2024,AAPL,APPLE,Buy,10,5%,-50`
  assert.throws(() => parseBrokerCsv(robinhoodPercentPrice), /invalid numeric/i)
  for (const value of ['$$5', '--5', '+-5', '1.2.3', '12O']) {
    assert.throws(() => parseBrokerCsv(`Symbol,Quantity,Price\nAAPL,10,${value}`), /invalid numeric/i, value)
  }
})

test('Moomoo does not fabricate USD when a close-variant export omits currency', () => {
  const moomoo = `Side,Symbol,Name,Status,Filled@Avg Price,Fill Qty,Fill Price,Fill Time
Buy,SOFI,SoFi Technologies,Filled,120@26.48,120,26.48,"Sep 2, 2026 09:41:30 ET"`
  const row = parseBrokerCsv(moomoo).holdings[0]
  assert.equal(row.currency, '')
  assert.notEqual(row.usListing, true)
})

test('tastytrade rejects explicit opening short equity rows even after a long purchase', () => {
  const tasty = `Date,Type,Sub Type,Action,Symbol,Instrument Type,Description,Value,Quantity,Average Price,Commissions,Fees,Multiplier,Root Symbol,Underlying Symbol,Expiration Date,Strike Price,Call or Put,Order #,Currency
2026-12-21T10:00:00-0500,Trade,Buy to Open,BUY_TO_OPEN,NVDA,Equity,NVIDIA,-1205.00,10,-120.50,0.00,-0.01,,NVDA,NVDA,,,,123,USD
2026-12-22T10:00:00-0500,Trade,Sell to Open,SELL_TO_OPEN,NVDA,Equity,NVIDIA,1205.00,10,120.50,0.00,-0.01,,NVDA,NVDA,,,,124,USD`
  assert.throws(() => parseBrokerCsv(tasty), /short/i)
})

test('Schwab transactions reject concatenated multi-account exports', () => {
  const first = `"Transactions for account Individual ...789 as of 09/27/2026 02:03:53 AM ET"
Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount
10/01/2026,Buy,SCHW,SCHWAB CORP,10,$50.00,$0.00,"($500.00)"`
  const second = `\n"Transactions for account Roth ...321 as of 09/27/2026 02:03:53 AM ET"
Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount
10/02/2026,Buy,SCHW,SCHWAB CORP,5,$51.00,$0.00,"($255.00)"`
  assert.throws(() => parseBrokerCsv(first + second), /one account|multiple accounts/i)
})

test('a fully closed transaction history returns an empty estimated portfolio without inventing cash', () => {
  const roundTrip = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
4/1/2024,4/1/2024,4/3/2024,AAPL,Apple Inc,Sell,10,$150.00,"$1,500.00"
3/1/2024,3/1/2024,3/5/2024,AAPL,Apple Inc,Buy,10,$100.00,"($1,000.00)"`
  const portfolio = parseBrokerCsv(roundTrip)
  assertEstimated(portfolio, 'Robinhood')
  assert.equal(portfolio.holdings.length, 0)
  assert.equal(portfolio.cash, null)
  assert.equal(portfolio.net, null)
})

test('concatenated independent positions tables are rejected instead of silently using only the first', () => {
  const mixed = 'Symbol,Quantity\nAAPL,10\n\nSymbol,Quantity\nMSFT,5'
  assert.throws(() => parseBrokerCsv(mixed), /one account|multiple accounts|multiple positions sections/i)
})

test('Schwab option rows are excluded rather than reconstructed as pseudo-stock symbols', () => {
  const schwab = `"Transactions for account Individual ...789 as of 09/27/2026 02:03:53 AM ET"
Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount
10/01/2026,Buy,SCHW,SCHWAB CORP,10,$50.00,$0.00,"($500.00)"
10/02/2026,Buy,SCHW 10/16/26 95.0 C,SCHWAB CORP 10/16/26 95.0 C,1,$2.00,$0.65,"($200.65)"`
  const portfolio = parseBrokerCsv(schwab)
  assert.equal(portfolio.holdings.length, 1)
  assert.equal(portfolio.holdings[0].symbol, 'SCHW')
  assert.match(portfolio.source?.label ?? '', /unsupported rows skipped/i)
})

test('repeated positions headers continue only when one account is proven and otherwise reject ambiguity', () => {
  const paginated = `Account Number,Symbol,Quantity,Price
123,AAPL,10,100
Account Number,Symbol,Quantity,Price
123,MSFT,5,200`
  const portfolio = parseBrokerCsv(paginated)
  assert.deepEqual(portfolio.holdings.map(row => row.symbol), ['AAPL', 'MSFT'])
  assert.equal(portfolio.holdings[1].quantity, 5)

  assert.throws(() => parseBrokerCsv('Symbol,Quantity\nAAPL,10\nSymbol,Quantity\nMSFT,5'), /repeated positions header|multiple positions sections|one account/i)

  const conflicting = `Account Number,Symbol,Quantity
123,AAPL,10
Account Number,Symbol,Quantity
456,MSFT,5`
  assert.throws(() => parseBrokerCsv(conflicting), /one account|multiple accounts|repeated positions header/i)

  const repeatedSchwabHeader = schwabPositions + '\n"Symbol","Description","Qty (Quantity)","Price","Mkt Val (Market Value)","Cost Basis","Gain/Loss $","Security Type"\n"VTI","VANGUARD","1","$200.00","$200.00","$150.00","$50.00","ETF"'
  assert.throws(() => parseBrokerCsv(repeatedSchwabHeader), /repeated positions header|multiple positions sections|one account/i)

  const manual = 'Ticker,Shares\nAAPL,10\nTicker,Shares\nMSFT,5'
  assert.throws(() => parseMappedPositionsCsv(manual, { symbol: 'Ticker', quantity: 'Shares' }), /repeated positions header|multiple positions sections|one account/i)

  const manualPaginated = 'Account Number,Ticker,Shares\n123,AAPL,10\nAccount Number,Ticker,Shares\n123,MSFT,5'
  const manualPortfolio = parseMappedPositionsCsv(manualPaginated, { symbol: 'Ticker', quantity: 'Shares' })
  assert.deepEqual(manualPortfolio.holdings.map(row => row.symbol), ['AAPL', 'MSFT'])
})

test('bare Cost Basis is ambiguous while explicit total-cost headers still derive average cost', () => {
  const bare = parseBrokerCsv('Symbol,Quantity,Cost Basis\nAAPL,10,800').holdings[0]
  assert.equal(bare.average, null)

  for (const header of ['Cost Basis Total', 'Total Cost Basis']) {
    const row = parseBrokerCsv(`Symbol,Quantity,${header}\nAAPL,10,800`).holdings[0]
    assert.equal(row.average, 80, header)
  }
})

test('Robinhood rows with security evidence but no Trans Code throw instead of vanishing', () => {
  const csv = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
01/02/2024,01/02/2024,01/04/2024,AAPL,APPLE,Buy,10,100,-1000
01/03/2024,01/03/2024,01/05/2024,MSFT,MICROSOFT,,5,200,-1000`
  assert.throws(() => parseBrokerCsv(csv), /missing trans code|unsupported robinhood/i)
})

test('Firstrade quantity-bearing non-trade rows throw while benign rows may be skipped', () => {
  const transfer = `Symbol,Quantity,Price,Action,Description,TradeDate,SettledDate,Interest,Amount,Commission,Fee,CUSIP,RecordType
TSLA,2.00,1133.10,BUY,TESLA,2026-11-23,2026-11-26,0.00,-2266.20,0.00,0.00,X,Trade
TSLA,5.00,0.00,XFER,TESLA TRANSFER,2026-11-24,2026-11-27,0.00,0.00,0.00,0.00,X,Other`
  assert.throws(() => parseBrokerCsv(transfer), /non-trade|transfer|unsupported firstrade/i)

  const benign = `Symbol,Quantity,Price,Action,Description,TradeDate,SettledDate,Interest,Amount,Commission,Fee,CUSIP,RecordType
TSLA,2.00,1133.10,BUY,TESLA,2026-11-23,2026-11-26,0.00,-2266.20,0.00,0.00,X,Trade
,,,INTEREST,CASH INTEREST,2026-11-24,2026-11-27,0.01,0.01,0.00,0.00,,Other
,0.00,,Deposit,ACH DEPOSIT,2026-11-24,2026-11-24,0.00,100.00,0.00,0.00,,Financial
,,,XFER,CASH TRANSFER,2026-11-24,2026-11-27,0.00,100.00,0.00,0.00,,Other`
  assert.equal(parseBrokerCsv(benign).holdings[0].symbol, 'TSLA')
})

test('Moomoo interleaved continuation fills reject ambiguous order attribution', () => {
  const interleaved = `Side,Symbol,Name,Status,Filled@Avg Price,Fill Qty,Fill Price,Fill Time,Currency
Buy,SOFI,SoFi Technologies,Filled,200@26.48,120,26.48,"Sep 2, 2026 09:41:30 ET",USD
Buy,HOOD,Robinhood,Filled,50@100.00,50,100.00,"Sep 2, 2026 09:41:31 ET",USD
,,,,,80,26.48,"Sep 2, 2026 09:41:32 ET",`
  assert.throws(() => parseBrokerCsv(interleaved), /interleav|ambiguous|order attribution/i)
})

test('Moomoo grouped continuation fills reconcile order totals and remain supported', () => {
  const grouped = `Side,Symbol,Name,Status,Filled@Avg Price,Fill Qty,Fill Price,Fill Time,Currency
Buy,SOFI,SoFi Technologies,Filled,200@26.48,120,26.48,"Sep 2, 2026 09:41:30 ET",USD
,,,,,80,26.48,"Sep 2, 2026 09:41:31 ET",
Buy,HOOD,Robinhood,Filled,100@100.00,60,100.00,"Sep 2, 2026 09:41:32 ET",USD
,,,,,40,100.00,"Sep 2, 2026 09:41:33 ET",`
  const portfolio = parseBrokerCsv(grouped)
  const sofi = portfolio.holdings.find(row => row.symbol === 'SOFI')
  const hood = portfolio.holdings.find(row => row.symbol === 'HOOD')
  assert.equal(sofi.quantity, 200)
  assert.equal(sofi.average, 26.48)
  assert.equal(hood.quantity, 100)
  assert.equal(hood.average, 100)
})

test('Moomoo fills that do not reconcile with their order total reject malformed history', () => {
  const incomplete = `Side,Symbol,Name,Status,Filled@Avg Price,Fill Qty,Fill Price,Fill Time,Currency
Buy,SOFI,SoFi Technologies,Filled,200@26.48,120,26.48,"Sep 2, 2026 09:41:30 ET",USD`
  assert.throws(() => parseBrokerCsv(incomplete), /reconcile|order total|filled@avg price/i)
})

test('benign end footers are ignored without hiding malformed position rows', () => {
  const generic = parseBrokerCsv('Symbol,Quantity\nAAPL,10\nEND OF FILE')
  assert.equal(generic.holdings.length, 1)
  assert.equal(generic.holdings[0].symbol, 'AAPL')

  const fidelity = parseBrokerCsv(fidelityPositions + '\nEnd of report')
  assert.equal(fidelity.holdings.length, 2)

  assert.throws(() => parseBrokerCsv('Symbol,Quantity\nAAPL'), /missing quantity/i)
})

test('negative buy quantities throw instead of being sign-flipped', () => {
  const csv = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
01/02/2024,01/02/2024,01/04/2024,AAPL,APPLE,Buy,-10,100,1000`
  assert.throws(() => parseBrokerCsv(csv), /negative.*buy|buy.*negative|sign/i)
})

test('duplicate position symbols consolidate with additive and quantity-weighted metrics', () => {
  const csv = `Symbol,Quantity,Price,Market Value,Cost Basis Per Share,Unrealized P/L
AAPL,10,100,1000,90,100
AAPL,5,100,500,80,50`
  const portfolio = parseBrokerCsv(csv)
  assert.equal(portfolio.holdings.length, 1)
  const row = portfolio.holdings[0]
  assert.equal(row.quantity, 15)
  assert.equal(row.price, 100)
  assert.equal(row.value, 1500)
  assert.ok(Math.abs(row.average - (1300 / 15)) < 0.000000001)
  assert.equal(row.unrealized, 150)
  assert.match(portfolio.source?.label ?? '', /duplicate symbol rows consolidated/i)
})

test('duplicate consolidation nulls incomplete metrics, keeps currencies distinct and rejects exact duplicates', () => {
  const csv = `Symbol,Quantity,Price,Market Value,Cost Basis Per Share,Unrealized P/L,Currency
AAPL,10,100,1000,90,100,USD
AAPL,5,,,,,USD
AAPL,2,100,200,90,10,CAD`
  const portfolio = parseBrokerCsv(csv)
  assert.equal(portfolio.holdings.length, 2)
  const usd = portfolio.holdings.find(row => row.currency === 'USD')
  const cad = portfolio.holdings.find(row => row.currency === 'CAD')
  assert.equal(usd.quantity, 15)
  assert.equal(usd.price, null)
  assert.equal(usd.value, null)
  assert.equal(usd.average, null)
  assert.equal(usd.unrealized, null)
  assert.equal(cad.quantity, 2)
  assert.equal(cad.value, 200)

  assert.throws(() => parseBrokerCsv('Symbol,Quantity\nAAPL,10\nAAPL,10'), /exact duplicate|duplicated positions section|indistinguishable/i)
})

test('Vanguard combined exports stop positions parsing at canonical transaction headers', () => {
  const positionsHeader = 'Account Number,Investment Name,Symbol,Shares,Share Price,Total Value,'
  const positionRows = [
    '12345678,Vanguard Total Stock Market Index Fund,VTSAX,3.5,100,350,',
    '12345678,Vanguard Total International Stock Index Fund,VTIAX,2,50,100,'
  ].join('\n')
  const modernPrefix = 'Account Number,Trade Date,Settlement Date,Transaction Type,Transaction Description,Investment Name,Symbol,Shares,Share Price,Principal Amount'
  const modernSuffix = 'Net Amount,Accrued Interest,Account Type,'
  const variants = [
    ['modern Commission Fees', `${modernPrefix},Commission Fees,${modernSuffix}`],
    ['modern Commissions and Fees', `${modernPrefix},Commissions and Fees,${modernSuffix}`],
    ['older Process Date layout', 'Account Number,Trade Date,Process Date,Transaction Type,Transaction Description,Investment Name,Share Price,Shares,Gross Amount,Net Amount,']
  ]
  for (const [label, transactionHeader] of variants) {
    const transactionRow = '12345678,12/01/2026,12/03/2026,Buy,BUY,Vanguard Total Stock Market Index Fund,VTSAX,1,100,100,0,100,0,Cash'
    const portfolio = parseBrokerCsv(`${positionsHeader}\n${positionRows}\n\n\n${transactionHeader}\n${transactionRow}`)
    assert.equal(portfolio.source?.kind, 'positions', label)
    assert.deepEqual(portfolio.holdings.map(row => row.symbol), ['VTSAX', 'VTIAX'], label)
    assert.equal(portfolio.holdings[0].quantity, 3.5, label)
    assert.equal(portfolio.holdings[0].price, 100, label)
    assert.equal(portfolio.holdings[0].value, 350, label)
    assert.equal(portfolio.holdings[0].average, null, label)
    assert.equal(portfolio.holdings[0].currency, '', label)
  }
})

test('Vanguard total rows are skipped only without a symbol and do not fabricate basis or currency', () => {
  const header = 'Account Number,Investment Name,Symbol,Shares,Share Price,Total Value'
  const csv = `${header}
12345678,Vanguard Total Stock Market Index Fund,VTSAX,3.5,100,350
12345678,Total,,,,"1,500.00"`
  const portfolio = parseBrokerCsv(csv)
  assert.equal(portfolio.holdings.length, 1)
  assert.equal(portfolio.holdings[0].symbol, 'VTSAX')
  assert.equal(portfolio.holdings[0].average, null)
  assert.equal(portfolio.holdings[0].currency, '')
  assert.equal(portfolio.currency, '')
  assert.equal(portfolio.cash, null)

  const withMissingPlaceholders = csv.replace('12345678,Total,,,,"1,500.00"', '12345678,Total,,--,--,"1,500.00"')
  assert.equal(parseBrokerCsv(withMissingPlaceholders).holdings.length, 1)

  assert.throws(() => parseBrokerCsv(`${header}\n12345678,Total,,,,not-a-number`), /missing a symbol/i)
})

test('Vanguard transaction termination preserves multi-account and malformed-row failures', () => {
  const header = 'Account Number,Investment Name,Symbol,Shares,Share Price,Total Value'
  const transactionHeader = 'Account Number,Trade Date,Settlement Date,Transaction Type,Transaction Description,Investment Name,Symbol,Shares,Share Price,Principal Amount,Commission Fees,Net Amount,Accrued Interest,Account Type'
  const mixed = `${header}
111,Vanguard fund,VTSAX,1,100,100
222,Vanguard fund,VTIAX,1,50,50

${transactionHeader}`
  assert.throws(() => parseBrokerCsv(mixed), /one account|multiple accounts/i)

  const invalidQuantity = `${header}
12345678,Vanguard fund,VTSAX,not-a-number,100,100

${transactionHeader}`
  assert.throws(() => parseBrokerCsv(invalidQuantity), /invalid numeric/i)

  const partialHeaderLikeRow = `${header}
12345678,Vanguard fund,VTSAX,1,100,100
Account Number,Trade Date,Settlement Date`
  assert.throws(() => parseBrokerCsv(partialHeaderLikeRow))
})

test('tastytrade historical 18-column schema reconstructs equity trades without inventing currency', () => {
  const header = ['Date', 'Type', 'Action', 'Symbol', 'Instrument Type', 'Description', 'Value', 'Quantity', 'Average Price', 'Commissions', 'Fees', 'Multiplier', 'Root Symbol', 'Underlying Symbol', 'Expiration Date', 'Strike Price', 'Call or Put', 'Order #'].join(',')
  const stock = ['2022-01-03T10:00:00-0400', 'Trade', 'BUY_TO_OPEN', 'AAPL', 'Equity', 'APPLE INC', '-1000.00', '10', '-100.00', '0.00', '0.00', '', 'AAPL', 'AAPL', '', '', '', '1'].join(',')
  const option = ['2022-01-04T10:00:00-0400', 'Trade', 'BUY_TO_OPEN', 'AAPL230120C00150000', 'Equity Option', 'AAPL JAN 20 2023 150 CALL', '-200.00', '1', '-2.00', '0.00', '0.00', '', 'AAPL', 'AAPL', '2023-01-20', '150', 'C', '2'].join(',')
  const portfolio = parseBrokerCsv(`${header}\n${stock}\n${option}`)
  assertEstimated(portfolio, 'tastytrade')
  assert.equal(portfolio.holdings.length, 1)
  assert.equal(portfolio.holdings[0].symbol, 'AAPL')
  assert.equal(portfolio.holdings[0].quantity, 10)
  assert.equal(portfolio.holdings[0].average, 100)
  assert.equal(portfolio.holdings[0].currency, '')
  assert.equal(portfolio.currency, '')
  assert.notEqual(portfolio.holdings[0].usListing, true)
  assert.match(portfolio.source?.label ?? '', /unsupported rows skipped/i)
})

test('tastytrade historical schema sniff remains exact instead of weakening modern requirements', () => {
  const header = ['Date', 'Type', 'Action', 'Symbol', 'Instrument Type', 'Description', 'Value', 'Quantity', 'Average Price', 'Commissions', 'Fees', 'Multiplier', 'Root Symbol', 'Underlying Symbol', 'Expiration Date', 'Strike Price', 'Call or Put', 'Order #'].join(',')
  const row = ['2022-01-03T10:00:00-0400', 'Trade', 'BUY_TO_OPEN', 'AAPL', 'Equity', 'APPLE INC', '-1000.00', '10', '-100.00', '0.00', '0.00', '', 'AAPL', 'AAPL', '', '', '', '1'].join(',')
  for (const text of [
    `${header},Unexpected\n${row},x`,
    `${header},Sub Type\n${row},Buy to Open`,
    `${header.replace('Order #', 'Order')}\n${row}`
  ]) {
    const error = thrown(() => parseBrokerCsv(text))
    assert.ok(error instanceof UnknownBrokerCsvError)
  }
})

test('Moomoo positions labels parse cost and P/L while dotted options are excluded', () => {
  const csv = `Symbol,Name,Quantity,Current Price,Diluted Cost,Market Value,P/L,Currency
AAPL,Apple Inc,10,190,150,1900,400,USD
US.AAPL250926C235000,Apple derivative,1,3,2,300,100,USD
US..SPXW260330C6330000,Index derivative,1,4,3,400,100,USD`
  const portfolio = parseBrokerCsv(csv)
  assert.equal(portfolio.holdings.length, 1)
  const row = portfolio.holdings[0]
  assert.equal(row.symbol, 'AAPL')
  assert.equal(row.price, 190)
  assert.equal(row.value, 1900)
  assert.equal(row.average, 150)
  assert.equal(row.unrealized, 400)
  assert.equal(row.currency, 'USD')
  assert.match(portfolio.source?.label ?? '', /unsupported rows skipped/i)
})

test('market-prefixed option detection requires a valid dated option suffix', () => {
  assert.equal(looksOptionSymbol('US.AAPL250926C235000'), true)
  assert.equal(looksOptionSymbol('US.AAPL250926P235000'), true)
  assert.equal(looksOptionSymbol('HK.TCH261127C185000'), true)
  assert.equal(looksOptionSymbol('US..SPXW260330C6330000'), true)
  assert.equal(looksOptionSymbol('US.AAPL250230C235000'), false)
  assert.equal(looksOptionSymbol('US.AAPL260229C235000'), false)
  assert.equal(looksOptionSymbol('US.AAPL250926X235000'), false)
  assert.equal(looksOptionSymbol('USA.AAPL250926C235000'), false)
  assert.equal(looksOptionSymbol('US.AAPL250926C'), false)
})

test('Moomoo Code positions are accepted only in clearly positions-shaped tables', () => {
  const csv = `Code,Name,Qty,Mkt Price,Mkt Value,Diluted Cost,P/L,Currency
MSFT,Microsoft,4,400,1600,350,200,USD`
  const row = parseBrokerCsv(csv).holdings[0]
  assert.equal(row.symbol, 'MSFT')
  assert.equal(row.quantity, 4)
  assert.equal(row.price, 400)
  assert.equal(row.value, 1600)
  assert.equal(row.average, 350)
  assert.equal(row.unrealized, 200)
  assert.equal(row.currency, 'USD')

  const transactionShaped = `Date,Code,Quantity,Mkt Price,Mkt Value,Action
2026-01-02,BUY,10,100,1000,BUY`
  const error = thrown(() => parseBrokerCsv(transactionShaped))
  assert.ok(error instanceof UnknownBrokerCsvError)

  const datedCodeRows = `Date,Code,Quantity,Mkt Price,Mkt Value
2026-01-02,BUY,10,100,1000`
  const datedError = thrown(() => parseBrokerCsv(datedCodeRows))
  assert.ok(datedError instanceof UnknownBrokerCsvError)

  const transactionTypeCodeRows = `Transaction Type,Code,Quantity,Mkt Price,Mkt Value
Order,BUY,10,100,1000`
  const transactionTypeError = thrown(() => parseBrokerCsv(transactionTypeCodeRows))
  assert.ok(transactionTypeError instanceof UnknownBrokerCsvError)

  const duplicateCodeRows = `Code,Code,Qty,Mkt Price,Mkt Value
MSFT,MSFT,4,400,1600`
  const duplicateCodeError = thrown(() => parseBrokerCsv(duplicateCodeRows))
  assert.ok(duplicateCodeError instanceof UnknownBrokerCsvError)
})

test('Moomoo dotted option symbols are excluded from transaction reconstruction', () => {
  const moomoo = `Side,Symbol,Name,Status,Filled@Avg Price,Fill Qty,Fill Price,Fill Time,Currency
Buy,SOFI,SoFi Technologies,Filled,100@10.00,100,10.00,"Sep 2, 2026 09:41:30 ET",USD
Buy,US.AAPL250926C235000,Apple derivative,Filled,1@2.00,1,2.00,"Sep 2, 2026 09:41:31 ET",USD`
  const portfolio = parseBrokerCsv(moomoo)
  assert.equal(portfolio.holdings.length, 1)
  assert.equal(portfolio.holdings[0].symbol, 'SOFI')
  assert.match(portfolio.source?.label ?? '', /unsupported rows skipped/i)
})

test('a trade history is refused instead of being added up as holdings', () => {
  const trades = 'Date,Type,Symbol,Quantity,Price\n2026-01-02,Buy,AAPL,10,100\n2026-02-02,Sell,AAPL,4,120'
  assert.throws(() => parseBrokerCsv(trades), /trade history/i)
  const mapping = { symbol: 'Symbol', quantity: 'Quantity', price: 'Price' }
  assert.throws(() => parseMappedPositionsCsv(trades.replace('Type', 'Action'), mapping), /trade history/i)
  assert.throws(() => parseMappedPositionsCsv('Symbol,Side,Quantity,Price\nTSLA,Short,10,250', mapping), /short/i)
  const held = parseMappedPositionsCsv('Symbol,Type,Quantity,Price\nTSLA,Margin,10,250', mapping)
  assert.equal(held.holdings[0].quantity, 10)
})

const fidelity = rows => 'Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value,Type\n' + rows.join('\n')

test('funds whose names look like options or cash are kept', () => {
  const { holdings } = parseBrokerCsv(fidelity([
    'Z1,Ind,QYLD,GLOBAL X NASDAQ 100 COVERED CALL ETF,1000,$17,"$17,000",Cash',
    'Z1,Ind,USD,PROSHARES ULTRA SEMICONDUCTORS,100,$90,"$9,000",Margin',
    'Z1,Ind,CASH,PATHWARD FINANCIAL INC,10,$80,$800,Margin',
    'Z1,Ind,SGVT,SCHWAB GOVERNMENT MONEY MARKET ETF,100,$100,"$10,000",Cash',
    'Z1,Ind,FXAIX,FIDELITY 500 INDEX FUND,10,$200,"$2,000",Cash',
    'Z1,Ind,BRK/B,BERKSHIRE HATHAWAY,2,$500,"$1,000",Cash',
    'Z1,Ind,SPAXX**,FIDELITY GOVERNMENT MONEY MARKET,500,$1,$500,Cash'
  ]))
  assert.deepEqual(holdings.map(row => row.symbol), ['QYLD', 'USD', 'CASH', 'SGVT', 'FXAIX', 'BRK B'])
  assert.equal(holdings[4].usListing, undefined, 'mutual funds have no chart')
  assert.equal(looksOptionSymbol('AAPL', 'AAPL JAN 16 2027 150 CALL'), true)
})

test('ordinary dividends do not block a trade history', () => {
  const robinhood = 'Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n' +
    '1/2/2026,1/2/2026,1/3/2026,ET,Energy Transfer LP,Buy,100,$17,($1700)\n'
  const { holdings } = parseBrokerCsv(robinhood +
    '2/19/2026,2/19/2026,2/19/2026,ET,Cash Div: 100 shares at 0.33 Energy Transfer LP,CDIV,,,$33.00')
  assert.equal(holdings[0].quantity, 100)
  assert.throws(() => parseBrokerCsv(robinhood +
    '2/19/2026,2/19/2026,2/19/2026,ET,Energy Transfer LP ACAT transfer,ACATO,100,,'), /corporate action/i)
})

test('a large unrecognized CSV is rejected quickly', () => {
  const row = Array.from({ length: 12 }, (_, i) => 'value ' + i).join(',')
  const text = 'a,b,c,d,e,f,g,h,i,j,k,l\n' + (row + '\n').repeat(40_000)
  const started = performance.now()
  assert.throws(() => parseBrokerCsv(text), UnknownBrokerCsvError)
  assert.ok(performance.now() - started < 3000, 'took ' + Math.round(performance.now() - started) + ' ms')
})
