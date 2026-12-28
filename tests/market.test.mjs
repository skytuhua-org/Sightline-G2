import test from 'node:test'
import assert from 'node:assert/strict'
import { recentHistory } from '../src/market.ts'

function bars(url) {
  const [, , , , symbol] = new URL(url).pathname.split('/')
  return Response.json({ data: { symbol, currency: 'USD', timeframe: '15min', bars: [0, 1, 2].map(i => ({
    timestamp: new Date(Date.UTC(2026, 11, 23, 15, i * 15)).toISOString(), open: '10', high: '12', low: '9', close: '11'
  })) } })
}

test('going back to a chart within the minute does not download it again', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 23, 16) })
  const fetch = t.mock.method(globalThis, 'fetch', async url => bars(url))
  const first = await recentHistory('MSFT', 15)
  await recentHistory('AAPL', 15)
  assert.equal((await recentHistory('MSFT', 15)).bars, first.bars)
  assert.equal(fetch.mock.callCount(), 2)
  t.mock.timers.tick(60_000)
  await recentHistory('MSFT', 15)
  assert.equal(fetch.mock.callCount(), 3, 'the minute refresh still gets new bars')
})

test('failed and cancelled downloads are never reused', async t => {
  let ok = false
  t.mock.method(globalThis, 'fetch', async url => ok ? bars(url) : new Response('', { status: 500 }))
  await assert.rejects(recentHistory('NVDA', 15))
  ok = true
  assert.equal((await recentHistory('NVDA', 15)).bars.length, 3)
  await assert.rejects(recentHistory('NVDA', 15, AbortSignal.abort()), { name: 'AbortError' })
})
