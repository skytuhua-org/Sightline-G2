import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchStockQuote, normalizeTicker, searchStocks } from '../src/stocks.ts'
import { findMarket } from '../src/search.ts'

test('broad stock directory resolves spoken company names and ETFs without stopword false positives', () => {
  assert.equal(findMarket('Palantir'), 'PLTR')
  assert.equal(findMarket('show me Broadcom'), 'AVGO')
  assert.equal(findMarket('Advanced Micro Devices'), 'AMD')
  assert.equal(findMarket('Berkshire Hathaway'), 'BRK.B')
  assert.equal(findMarket('Visa'), 'V')
  assert.equal(findMarket('V'), 'V')
  assert.equal(findMarket('ServiceNow'), 'NOW')
  assert.equal(findMarket('Vanguard S&P 500'), 'VOO')
  assert.equal(findMarket('Coinbase'), 'COIN')
  assert.equal(findMarket('Taiwan Semiconductor'), 'TSM')
  assert.equal(findMarket('show a chart now please'), undefined)
  assert.equal(findMarket('Bitcoin ETF or Ethereum'), undefined)
  assert.equal(findMarket('Bitcoin'), undefined)
})

test('searchStocks ranks exact ticker, prefix, company name, and custom valid US tickers', () => {
  const pal = searchStocks('pal')
  assert.equal(pal[0]?.symbol, 'PLTR')
  assert.ok(pal.some(item => item.symbol === 'PANW'))

  const exact = searchStocks('v')
  assert.equal(exact[0]?.symbol, 'V')
  assert.equal(exact[0]?.name, 'Visa')

  const brk = searchStocks('brk b')
  assert.equal(brk[0]?.symbol, 'BRK.B')

  const unlisted = searchStocks('cava')
  assert.equal(unlisted[0]?.symbol, 'CAVA')

  assert.deepEqual(searchStocks('bitcoin'), [])
  assert.equal(normalizeTicker(' brk b '), 'BRK.B')
  assert.equal(normalizeTicker('../bad'), undefined)
})

test('fetchStockQuote validates live USD stock quotes from Fintable', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), options })
    const symbol = new URL(url).pathname.split('/').at(-1)
    if (symbol === 'FAKE') return new Response('Not found', { status: 404 })
    return Response.json({
      data: { symbol, price: '84.25', previous_close: '82.00', currency: 'USD', trading_day: '2026-12-24' }
    })
  })
  const quote = await fetchStockQuote('pltr')
  assert.deepEqual(quote, { symbol: 'PLTR', price: 84.25, previousClose: 82, day: '2026-12-24' })
  assert.equal(calls[0].options.redirect, 'error')
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer')
  await assert.rejects(fetchStockQuote('FAKE'), /not found|unavailable/i)
})
