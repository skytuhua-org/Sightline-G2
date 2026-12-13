import assert from 'node:assert/strict'
import { test } from 'node:test'
import { indicatorData } from '../src/indicators.ts'
import { candles, stockHistory } from '../src/market.ts'

const rising = Array.from({ length: 48 }, (_, i) => ({ time: i + 1, close: i + 1 }))

test('SMA uses the full history before cropping to the visible bars', () => {
  assert.deepEqual(indicatorData(rising, 'none', 12, 2), { label: '', points: [] })
  const { points, label } = indicatorData(rising, 'sma', 12, 2)
  assert.equal(points.length, 12)
  assert.deepEqual(points[0], { time: 37, value: 27.5 })
  assert.equal(label, 'SMA 20 · 38.50')
  assert.equal(indicatorData(rising, 'sma', 48, 2).points[0].time, 20)
  assert.match(indicatorData(rising.slice(0, 19), 'sma', 24, 2).label, /Need 20 bars/)
})

test('RSI seeds 14 changes and keeps Wilder smoothing across zoom levels', () => {
  const bars = rising.slice(0, 15).concat({ time: 16, close: 2 })
  const result = indicatorData(bars, 'rsi', 12, 2)
  assert.deepEqual(result.points, [{ time: 15, value: 100 }, { time: 16, value: 50 }])
  assert.match(indicatorData(bars.slice(0, 14), 'rsi', 12, 2).label, /Need 15 bars/)
  const flat = rising.map(bar => ({ ...bar, close: 1 }))
  assert.equal(indicatorData(flat, 'rsi', 12, 2).label, 'RSI 14 · 50.0')
  const falling = rising.map(bar => ({ ...bar, close: 49 - bar.close }))
  assert.equal(indicatorData(falling, 'rsi', 12, 2).points.at(-1).value, 0)
})

test('Kraken volume uses the trade volume field and preserves zero and gaps', () => {
  const now = Math.floor(Date.now() / 1000)
  const rows = ['1.25', '0', null].map((volume, i) => [now - 120 + i * 60, 2, 3, 1, 2, 2, volume, 10])
  const bars = candles({ error: [], result: { XXBTZUSD: rows } }, 1)
  const { points, label } = indicatorData(bars, 'volume', 12, 2)
  assert.deepEqual(points.map(point => point.value), [1.25, 0])
  assert.match(label, /Unavailable/)
  assert.deepEqual(indicatorData(rising, 'volume', 12, 2).points, [])
})

test('Fintable volume is optional and invalid entries do not discard prices', async t => {
  const bars = ['', -1, 'bad', '1234'].map((volume, i) => ({
    timestamp: new Date(1700000000000 + i * 900000).toISOString(),
    open: '98', high: '100', low: '95', close: '99', volume
  }))
  const data = { symbol: 'AMD', timeframe: '15min', currency: 'USD', bars }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }))
  const history = await stockHistory('AMD', 15)
  assert.deepEqual(history.bars.map(bar => bar.volume), [undefined, undefined, undefined, 1234])
  assert.equal(indicatorData(history.bars, 'volume', 12, 2).label, 'Volume · 1.23K')
})
