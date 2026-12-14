import test from 'node:test'
import assert from 'node:assert/strict'
import { findMarket } from '../src/search.ts'
import stocks from '../ibkr-symbols.json' with { type: 'json' }

test('company names and spelled tickers select a single supported market', () => {
  for (const symbol of stocks) {
    const expected = symbol
    assert.deepEqual(findMarket(symbol), expected)
    assert.deepEqual(findMarket('show me ' + symbol.split('').join('. ') + '.'), expected)
  }
  assert.deepEqual(findMarket('Show Tesla, please.'), 'TSLA')
  assert.deepEqual(findMarket('S&P 500'), 'SPY')
  assert.deepEqual(findMarket('Bitcoin chart'), undefined)
  assert.equal(findMarket('Apple and Amazon'), undefined)
  assert.equal(findMarket('Pineapple'), undefined)
})
