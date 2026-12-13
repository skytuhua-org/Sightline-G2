import test from 'node:test'
import assert from 'node:assert/strict'
import { dailyQuote, overviewSymbols } from '../src/overview.ts'

test('overview shows unique benchmarks and largest eligible USD holdings', () => {
  const holdings = [
    ['QQQ', 9900], ['AAPL', 550], ['SPY', 20], ['MSFT', -1100], ['TSLA', 10], ['AAPL', 550]
  ].map(([symbol, value]) => ({ symbol, value, currency: 'USD', exchange: 'NASDAQ' }))
  holdings.push({ symbol: 'SAP', value: 15000, currency: 'EUR', exchange: 'IBIS' })
  assert.deepEqual(overviewSymbols(holdings), ['SPY', 'QQQ', 'MSFT', 'AAPL'])
  assert.deepEqual(overviewSymbols([]), ['SPY', 'QQQ'])
})

test('daily move is measured against the prior close', () => {
  const quote = dailyQuote([{ close: 150 }, { close: 200 }, { open: 195, close: 190 }])
  assert.equal(quote.change, '-5.00%')
  assert.equal(quote.close, '$190.00')
})
