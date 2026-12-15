import { test } from 'node:test'
import assert from 'node:assert/strict'
import { intervals, labels, stockHistory } from '../src/market.ts'
import { quote } from '../src/display.ts'

test('every selectable stock interval maps to Fintable and unsupported periods never fetch', async t => {
  const requestOptions = []
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    requestOptions.push(options)
    const { hostname, searchParams } = new URL(url)
    assert.equal(hostname, 'fintable.io')
    const bars = [1, 2].map(i => ({
      timestamp: new Date(1700000000000 + i * 60000).toISOString(), open: 99, high: 105, low: 93, close: 100
    }))
    return Response.json({ data: { symbol: 'MSFT', currency: 'USD', timeframe: searchParams.get('timeframe'), bars } })
  })
  assert.deepEqual(labels, ['1m', '5m', '15m', '1h', '1D', '1W', '1M'])
  for (const minutes of intervals) await stockHistory('MSFT', minutes)
  await assert.rejects(stockHistory('MSFT', 240), /Unsupported/)
  assert.equal(fetch.mock.callCount(), 7)
  assert.equal(requestOptions.length, 7)
  for (const options of requestOptions) {
    assert.equal(options.redirect, 'error')
    assert.equal(options.referrerPolicy, 'no-referrer')
  }
})

test('daily quote percent uses prior close instead of mislabeling last-bar open-to-close', () => {
  const bars = [
    { time: 1700000000, open: 98, high: 101, low: 97, close: 100 },
    { time: 1700086400, open: 104, high: 105, low: 101, close: 102 }
  ]
  const view = quote(bars, 'USD', 1440)
  assert.equal(view.change, 2)
  assert.equal(view.percent, '+2.00%')
})

test('contiguous intraday quote percent is close-to-close but a gap falls back to the bar open', () => {
  const contiguous = quote([
    { time: 1700000000, open: 98, high: 101, low: 97, close: 100 },
    { time: 1700000060, open: 101, high: 105, low: 100, close: 102 }
  ], 'USD', 1)
  assert.equal(contiguous.change, 2)

  const reopened = quote([
    { time: 1700000000, open: 98, high: 101, low: 97, close: 100 },
    { time: 1700000060, open: 101, high: 110, low: 100, close: 110 },
    { time: 1700086500, open: 100, high: 102, low: 99, close: 101 }
  ], 'USD', 1)
  assert.equal(reopened.change, 1)
  assert.equal(reopened.percent, '+1.00%')
})


test('minute history starts with the current trading day instead of repeating a broad capped scan', async t => {
  const today = new Date().toISOString().slice(0, 10)
  const urls = []
  const fetch = t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input)
    urls.push(url)
    const start = url.searchParams.get('start')
    const end = url.searchParams.get('end')
    if (start !== today || end !== today) {
      const bars = Array.from({ length: 1000 }, (_, index) => ({
        timestamp: new Date(Date.parse(today + 'T00:00:00Z') + index * 60000).toISOString(),
        open: '98', high: '100', low: '95', close: '99'
      }))
      return Response.json({ data: { symbol: 'AMD', timeframe: '1min', currency: 'USD', bars } })
    }
    const bars = [0, 1].map(index => ({
      timestamp: new Date(Date.parse(today + 'T14:30:00Z') + index * 60000).toISOString(),
      open: '98', high: '100', low: '95', close: '99'
    }))
    return Response.json({ data: { symbol: 'AMD', timeframe: '1min', currency: 'USD', bars } })
  })
  const history = await stockHistory('AMD', 1)
  assert.equal(history.bars.length, 2)
  assert.equal(fetch.mock.callCount(), 1, 'current-day minute data should need one request')
  assert.equal(urls[0].searchParams.get('start'), today)
  assert.equal(urls[0].searchParams.get('end'), today)
})
