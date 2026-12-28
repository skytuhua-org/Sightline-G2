import test from 'node:test'
import assert from 'node:assert/strict'
import { findMarket, typedSymbol } from '../src/search.ts'
import { searchStocks } from '../src/stocks.ts'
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

test('a supported ticker without a company alias still matches safely', () => {
  stocks.push('ZZZ')
  try {
    assert.equal(findMarket('ZZZ'), 'ZZZ')
    assert.equal(findMarket('show z z z please'), 'ZZZ')
  } finally {
    stocks.pop()
  }
})

test('a typed ticker is never swapped for a different company', () => {
  for (const ticker of ['WM', 'ON', 'AI', 'MO', 'ET', 'IT', 'SO', 'pl']) {
    assert.equal(typedSymbol(ticker, searchStocks(ticker)[0]), ticker.toUpperCase())
  }
  assert.equal(typedSymbol('Apple', searchStocks('Apple')[0]), 'AAPL')
  assert.equal(typedSymbol('palanti', searchStocks('palanti')[0]), 'PLTR')
  assert.equal(typedSymbol('brk.b', searchStocks('brk.b')[0]), 'BRK.B')
  assert.equal(typedSymbol('Home', searchStocks('Home')[0]), 'HD')
  assert.equal(typedSymbol('PALO', searchStocks('PALO')[0]), 'PANW')
})

test('a capital letter inside a name is not a ticker', () => {
  assert.notEqual(findMarket('T-Mobile'), 'T')
  assert.notEqual(findMarket("O'Reilly"), 'O')
  assert.notEqual(findMarket('T. Rowe Price'), 'T')
  assert.equal(findMarket('Show me T'), 'T')
  assert.equal(findMarket('Show me V.'), 'V')
  assert.equal(findMarket('chart for F, please'), 'F')
})
