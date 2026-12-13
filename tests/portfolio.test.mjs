import test from 'node:test'
import assert from 'node:assert/strict'
import { hasUSChart, parseStatement } from '../src/statement.ts'
import { stockHistory } from '../src/market.ts'

const csv = `Statement,Header,Field Name,Field Value
Statement,Data,Period,"December 11, 2026"
Account Information,Data,Account,DU999999
Account Information,Data,Base Currency,USD
Net Asset Value,Header,Asset Class,Prior Total,Current Long,Current Short,Current Total,Change
Net Asset Value,Data,Cash,0,0,0,0,0
Net Asset Value,Data,Total,1250,1200,0,"1,200.00",-50
Realized & Unrealized Performance Summary,Header,Asset Category,Symbol,Realized Total,Unrealized Total,Total
Realized & Unrealized Performance Summary,Data,Total (All Assets),,30,-50,-20
Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Mult,Cost Price,Cost Basis,Close Price,Value,Unrealized P/L,Code
Open Positions,Data,Summary,Stocks,USD,AMD,10,1,125,1250,120,1200,-50,
Open Positions,Total,,Stocks,USD,,,,,1250,,1200,-50,`

test('local IBKR import keeps period, cash, losses and fractional quantities, ignoring totals rows', () => {
  const report = parseStatement(csv.replace(',10,1,', ',10.25,1,'))
  assert.equal(report.period, 'December 11, 2026')
  assert.equal(report.holdings.length, 1)
  assert.equal(report.holdings[0].quantity, 10.25)
  assert.equal(report.holdings[0].unrealized, -50)
  assert.equal(report.net, 1200)
  assert.equal(report.cash, 0)
  assert.equal(report.realized, 30)
  assert.equal(report.unrealized, -50)
  assert.equal(report.daily, null)
  assert.doesNotMatch(JSON.stringify(report), /DU999999/)
  assert.throws(() => parseStatement('symbol,amount\nAMD,200'))
  assert.throws(() => parseStatement(csv + '\nAccount Information,Data,Account,DU333333'))
})

test('a statement uses only identifiable US listings for public charts', () => {
  const header = '\nFinancial Instrument Information,Header,Asset Category,Symbol,Listing Exch'
  const instrument = '\nFinancial Instrument Information,Data,Stocks,AMD,'
  const listed = csv + header + instrument + 'NASDAQ'
  assert.ok(hasUSChart(parseStatement(listed).holdings[0]))
  assert.ok(!hasUSChart(parseStatement(csv + header + instrument + 'LSE').holdings[0]))
  assert.ok(!hasUSChart(parseStatement(listed + instrument + 'LSE').holdings[0]))
})

test('stock history uses the most recent 48 valid bars and rejects a mismatched response', async t => {
  const bars = Array.from({ length: 60 }, (_, index) => ({
    timestamp: new Date(1700000000000 + index * 900000).toISOString(),
    open: '98', high: '100', low: '95', close: '99'
  }))
  const data = { symbol: 'AMD', timeframe: '15min', currency: 'USD', bars }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }))
  const history = await stockHistory('AMD', 15)
  assert.equal(history.bars.length, 48)
  assert.equal(history.bars[0].time, 1700000000 + 12 * 900)
  await assert.rejects(stockHistory('NVDA', 15), /Unexpected/)
  bars[59].low = '101'
  await assert.rejects(stockHistory('AMD', 15), /Invalid/)
})
