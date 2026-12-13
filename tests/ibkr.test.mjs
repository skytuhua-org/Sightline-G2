import { test } from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'

const contract = { isUS: true, exchange: 'NASDAQ', conid: 265598 }
const listings = { AAPL: [{ assetClass: 'STK', contracts: [
  { isUS: false, exchange: 'MEXI', conid: 38708077 }, contract
] }] }
const minute = 60000
const start = Date.UTC(2024, 6, 5, 13, 30)
const row = n => ({ t: start + minute * n, o: 101, h: 104, l: 100, c: 102 })
const history = { symbol: 'AAPL', data: [row(0), row(1)], mdAvailability: 'RpB' }

let instance = 0
async function provider(t, ...responses) {
  // Isolate rate windows and resolved contracts across tests.
  const api = await import('../ibkr.mjs?test=' + ++instance)
  const calls = []
  t.mock.method(https, 'get', options => {
    calls.push(options)
    const request = new EventEmitter()
    const reply = responses.shift()
    queueMicrotask(() => {
      if (reply instanceof Error) return request.emit('error', reply)
      const body = typeof reply === 'string' ? reply : JSON.stringify(reply ?? {})
      const response = Readable.from([Buffer.from(body)])
      response.statusCode = reply?.http ?? 200
      request.emit('response', response)
    })
    return request
  })
  return { ...api, calls }
}

test('allows only supported tickers and numeric intervals before any requests', async t => {
  const { ibkrHistory, ibkrSymbols, calls } = await provider(t)
  for (const symbol of ['AAPL', 'MSFT', 'NVDA', 'SPY']) assert.ok(ibkrSymbols.includes(symbol))
  for (const symbol of ['AAPL,SPY', 'AAPL&conid=1', 'aapl', '__proto__', ['AAPL'], null]) {
    await assert.rejects(ibkrHistory(symbol, 1), /Unsupported/)
  }
  for (const minutes of ['1', 0, 2, NaN, Infinity, null]) {
    await assert.rejects(ibkrHistory('AAPL', minutes), /Unsupported/)
  }
  assert.equal(calls.length, 0)
})

for (const [minutes, bar] of [[1, '1min'], [5, '5min'], [15, '15min'], [60, '1h'], [240, '4h'], [1440, '1d']]) {
  test('verified loopback GETs for ' + bar + ', resolving only the US contract', async t => {
    const { ibkrHistory, calls } = await provider(t, listings, { ...history, barLength: minutes * 60 })
    const result = await ibkrHistory('AAPL', minutes)
    assert.equal(result.delayed, false)
    assert.equal(calls.length, 2)
    for (const options of calls) {
      assert.equal(options.hostname, '127.0.0.1')
      assert.equal(options.port, 5000)
      assert.equal(options.servername, 'localhost')
      assert.equal(options.rejectUnauthorized, true)
      assert.equal(options.agent, false)
      assert.deepEqual(Object.keys(options.headers), ['Host', 'Accept'])
      assert.ok(options.signal instanceof AbortSignal)
    }
    assert.equal(calls[0].signal, calls[1].signal)
    assert.equal(calls[0].path, '/v1/api/trsrv/stocks?symbols=AAPL')
    const url = new URL(calls[1].path, 'https://localhost:5000')
    assert.equal(url.pathname, '/v1/api/iserver/marketdata/history')
    assert.equal(url.searchParams.get('conid'), '265598')
    assert.equal(url.searchParams.get('bar'), bar)
    assert.equal(url.searchParams.get('outsideRth'), 'false')
    assert.equal(url.searchParams.get('source'), 'Last')
  })
}

test('sorts, deduplicates, converts milliseconds, and keeps the last 48 closed-session bars', async t => {
  const data = Array.from({ length: 55 }, (_, n) => row(n)).reverse()
  data.push({ ...row(54), c: 103 })
  const { ibkrHistory } = await provider(t, listings, { ...history, data, mdAvailability: 'DPB' })
  const { bars, delayed } = await ibkrHistory('AAPL', 1)
  assert.equal(delayed, true)
  assert.equal(bars.length, 48)
  assert.deepEqual(bars.map(bar => bar.time), Array.from({ length: 48 }, (_, n) => start / 1000 + (n + 7) * 60))
  assert.deepEqual(bars.at(-1), { time: row(54).t / 1000, open: 101, high: 104, low: 100, close: 103 })
})

test('reports frozen, frozen delayed, and unknown timelines and reuses a contract', async t => {
  const replies = ['Z', 'YpB', 'S', undefined].map(mdAvailability => ({ ...history, mdAvailability, mktDataDelay: 22 }))
  const { ibkrHistory, calls } = await provider(t, listings, ...replies)
  for (const expected of [[false, true], [true, true], [null, false], [null, false]]) {
    const { delayed, frozen } = await ibkrHistory('AAPL', 15)
    assert.deepEqual([delayed, frozen], expected)
  }
  assert.equal(calls.length, 5)
})

test('one fallback for an empty weekend window and one request chain for duplicate reads', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2024, 6, 7, 18) })
  const { ibkrHistory, calls } = await provider(t, listings, { data: [] }, history)
  const results = await Promise.all([ibkrHistory('AAPL', 1), ibkrHistory('AAPL', 1)])
  assert.deepEqual(results[0], results[1])
  assert.equal(results[0].bars.length, 2)
  assert.equal(calls.length, 3)
  assert.equal(new URL(calls[2].path, 'https://localhost').searchParams.get('startTime'), '20240705-21:00:00')
})

test('rejects missing or ambiguous US contracts', async t => {
  const listingsFor = contracts => ({ AAPL: [{ assetClass: 'STK', contracts }] })
  const { ibkrHistory, calls } = await provider(t, listingsFor([]), listingsFor([contract, { ...contract, conid: 1 }]))
  await assert.rejects(ibkrHistory('AAPL', 15), /unique US/)
  await assert.rejects(ibkrHistory('AAPL', 15), /unique US/)
  assert.equal(calls.length, 2)
})

test('a holiday closure reported as a history error falls back to the previous Friday', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2024, 8, 3, 12) })
  const { ibkrHistory, calls } = await provider(t, listings, { http: 500, error: 'HMDS query returned no data' }, history)
  assert.equal((await ibkrHistory('AAPL', 1)).bars.length, 2)
  assert.equal(new URL(calls[2].path, 'https://localhost').searchParams.get('startTime'), '20240830-21:00:00')
})

test('rejects mismatched, invalid or empty histories', async t => {
  const { ibkrHistory } = await provider(t, listings,
    { ...history, symbol: 'NVDA' }, { ...history, barLength: 60 },
    { data: [row(0), { ...row(1), h: 99 }] }, { data: [] })
  for (const expected of [/Invalid/, /Invalid/, /Invalid/, /No IBKR bars/]) {
    await assert.rejects(ibkrHistory('AAPL', 15), expected)
  }
})

test('sanitizes connection, certificate, login and permission failures', async t => {
  const { ibkrHistory } = await provider(t, Error('private detail'),
    Object.assign(Error('private detail'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
    { http: 401, error: 'private detail' }, { http: 302 }, { http: 403, error: 'no subscriptions: private detail' })
  for (const expected of [/running/, /TLS/, /Sign in/, /Sign in/, /permissions/]) {
    await assert.rejects(ibkrHistory('AAPL', 15), error => {
      assert.doesNotMatch(error.message, /private detail/)
      return expected.test(error.message)
    })
  }
})

test('handles unavailable data, HTML login, throttling and malformed replies', async t => {
  const { ibkrHistory } = await provider(t, listings, { mdAvailability: 'N' }, '<html>', { http: 429 }, '{')
  for (const expected of [/permissions/, /Sign in/, /limit/, /Invalid/]) {
    await assert.rejects(ibkrHistory('AAPL', 15), expected)
  }
})

test('bounds request bursts', async t => {
  const { ibkrHistory, calls } = await provider(t, listings, history, history, history, history)
  for (let i = 0; i < 4; i++) await ibkrHistory('AAPL', 15)
  await assert.rejects(ibkrHistory('AAPL', 15), /limit/)
  assert.equal(calls.length, 5)
})
