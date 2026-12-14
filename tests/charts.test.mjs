import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { intervals, labels, stockHistory } from '../src/market.ts'

test('every selectable stock interval maps to Fintable and unsupported periods never fetch', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    const { hostname, searchParams } = new URL(url)
    assert.equal(hostname, 'fintable.io')
    const bars = [1, 2].map(i => ({
      timestamp: new Date(1700000000000 + i * 60000).toISOString(), open: 99, high: 105, low: 93, close: 100
    }))
    return Response.json({ data: { symbol: 'MSFT', currency: 'USD', timeframe: searchParams.get('timeframe'), bars } })
  })
  assert.deepEqual(labels, ['1m', '5m', '15m', '1h', '1D'])
  for (const minutes of intervals) await stockHistory('MSFT', minutes)
  await assert.rejects(stockHistory('MSFT', 240), /Unsupported/)
  assert.equal(fetch.mock.callCount(), 5)
})

test('network permissions only include the remaining stock, portfolio and chart services', () => {
  const manifest = JSON.parse(readFileSync(new URL('../app.json', import.meta.url)))
  assert.deepEqual(manifest.permissions.find(p => p.name === 'network').whitelist, [
    'https://fintable.io', 'https://finnhub.io', 'wss://ws.finnhub.io',
    'https://ndcdyn.interactivebrokers.com', 'https://www.tradingview.com'
  ])
})
