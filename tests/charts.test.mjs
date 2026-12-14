import { test } from 'node:test'
import assert from 'node:assert/strict'
import { candles, marketUrl } from '../src/market.ts'

test('Kraken pair mapping, ordering and stale data detection', () => {
  assert.match(marketUrl('BTC', 15), /pair=XBTUSD&interval=15$/)
  const now = Math.floor(Date.now() / 1000)
  const row = time => [time, '99', '105', '93', '100']
  const parse = (...rows) => candles({ error: [], result: { XXBTZUSD: rows, last: now } }, 1)
  assert.equal(parse(row(now - 60), row(now))[1].close, 100)
  assert.throws(() => parse(row(now), row(now - 60)), /Invalid candle/)
  assert.throws(() => parse(row(now - 500), row(now - 440)), /Stale candles/)
  assert.throws(() => parse(row(now - 60), [now, 1, 2, 0, 100]), /Invalid candle/)
})
