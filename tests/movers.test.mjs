import assert from 'node:assert/strict'
import test from 'node:test'
import { loadMovers } from '../src/movers.ts'

const signal = new AbortController().signal
const stock = { symbol: 'AMD', exchange: 'NASDAQ', currency: 'USD', price: 100, quantity: 2 }

function history(symbol, close, day = '2025-05-06') {
  const bars = ['2025-05-02', day].map((date, i) => ({
    timestamp: date + 'T00:00:00Z', open: '95', high: '150', low: '50', close: i ? String(close) : '93'
  }))
  return Response.json({ data: { symbol, currency: 'USD', timeframe: '1day', bars } })
}

test('ranks price changes by magnitude using the last daily close after the period end', async t => {
  const holdings = [stock, { ...stock, symbol: 'BRK B', price: 80 }, { ...stock, symbol: 'NVDA' },
    { ...stock, symbol: 'TSLA' }]
  const request = t.mock.method(globalThis, 'fetch', async url => {
    const symbol = new URL(url).pathname.split('/').at(-2)
    if (symbol === 'AMD') return history(symbol, 105)
    if (symbol === 'BRK.B') return history(symbol, 70)
    if (symbol === 'NVDA') return history(symbol, 150, '2025-05-05')
    throw Error('offline')
  })
  const result = await loadMovers({ period: 'May 1, 2025 - May 5, 2025', holdings }, signal)
  assert.equal(result.since, '2025-05-05')
  assert.deepEqual(result.rows.map(row => row.percent), [-12.5, 5])
  assert.equal(result.rows[0].holding, holdings[1])
  assert.equal(result.rows[0].date, '2025-05-06')
  assert.match(result.note, /2 unavailable/)
  for (const { arguments: [url, options] } of request.mock.calls) {
    assert.equal(new URL(url).searchParams.get('timeframe'), '1day')
    assert.equal(options.signal, signal)
  }
})

test('skips invalid periods, missing prices and unsupported listings before fetching', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => history('AMD', 120))
  for (const period of [undefined, 'unknown', 'February 30, 2025', 'Mayday 5, 2025']) {
    assert.equal((await loadMovers({ period, holdings: [stock] }, signal)).rows.length, 0)
  }
  const holdings = [{ ...stock, price: null }, { ...stock, price: 0 }, { ...stock, currency: 'EUR' },
    { ...stock, exchange: 'LSE' }, { ...stock, exchange: undefined }]
  const result = await loadMovers({ period: 'May 5, 2025', holdings }, signal)
  assert.ok(result.note)
  assert.equal(request.mock.callCount(), 0)
})

test('caps requests at ten distinct symbols and reports partial coverage', async t => {
  const holdings = [stock, stock, ...Array.from({ length: 10 }, (_, i) => ({ ...stock, symbol: 'S' + i }))]
  const request = t.mock.method(globalThis, 'fetch', async url => history(new URL(url).pathname.split('/').at(-2), 100))
  const result = await loadMovers({ period: '2025-05-05', holdings }, signal)
  assert.equal(request.mock.callCount(), 10)
  assert.equal(new Set(result.rows.map(row => row.holding.symbol)).size, 10)
  assert.match(result.note, /10 of 11/)
  const all = await loadMovers({ period: '2025-05-05', holdings }, signal, result)
  assert.equal(request.mock.callCount(), 11)
  assert.equal(all.rows.length, 11)
  assert.equal(all.more, false)
})

test('aborting stops further requests and rejects the result', async t => {
  const controller = new AbortController()
  const request = t.mock.method(globalThis, 'fetch', async () => {
    controller.abort()
    throw controller.signal.reason
  })
  const holdings = [stock, { ...stock, symbol: 'MSFT' }]
  await assert.rejects(loadMovers({ period: 'May 5, 2025', holdings }, controller.signal), { name: 'AbortError' })
  assert.equal(request.mock.callCount(), 1)
})

test('reports a fetch error when every requested symbol fails', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw Error('offline') })
  await assert.rejects(loadMovers({ period: 'May 5, 2025', holdings: [stock] }, signal), /Check your connection/)
})
