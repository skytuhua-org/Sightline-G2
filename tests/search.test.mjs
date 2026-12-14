import test from 'node:test'
import assert from 'node:assert/strict'
import { findMarket } from '../src/search.ts'
import { markets } from '../src/market.ts'
import stocks from '../ibkr-symbols.json' with { type: 'json' }

test('company names and spelled tickers select a single supported market', () => {
  for (const symbol of [...stocks, ...markets]) {
    const expected = { symbol, stock: stocks.includes(symbol) }
    assert.deepEqual(findMarket(symbol), expected)
    assert.deepEqual(findMarket('show me ' + symbol.split('').join('. ') + '.'), expected)
  }
  assert.deepEqual(findMarket('Show Tesla, please.'), { symbol: 'TSLA', stock: true })
  assert.deepEqual(findMarket('S&P 500'), { symbol: 'SPY', stock: true })
  assert.deepEqual(findMarket('Bitcoin chart'), { symbol: 'BTC', stock: false })
  assert.equal(findMarket('Apple and Amazon'), undefined)
  assert.equal(findMarket('Pineapple'), undefined)
})
