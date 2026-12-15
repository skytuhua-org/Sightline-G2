import assert from 'node:assert/strict'
import { test } from 'node:test'
import { indicatorData } from '../src/indicators.ts'
import { stockHistory } from '../src/market.ts'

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

test('volume preserves zero and gaps', () => {
  const bars = [1.25, 0, undefined].map((volume, time) => ({ time, volume }))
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

test('stockHistory retains warm-up bars so SMA 20 and RSI 14 span every zoom level up to 48 bars', async t => {
  const bars = Array.from({ length: 100 }, (_, i) => ({
    timestamp: new Date(1700000000000 + i * 900000).toISOString(),
    open: String(100 + i),
    high: String(102 + i),
    low: String(99 + i),
    close: String(101 + i),
    volume: String(1000 + i * 10)
  }))
  const data = { symbol: 'AAPL', timeframe: '15min', currency: 'USD', bars }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }))
  const history = await stockHistory('AAPL', 15)
  for (const zoom of [6, 12, 24, 36, 48]) {
    assert.equal(indicatorData(history.bars, 'sma', zoom, 2).points.length, zoom, `SMA 20 missing points at zoom ${zoom}`)
    assert.equal(indicatorData(history.bars, 'rsi', zoom, 2).points.length, zoom, `RSI 14 missing points at zoom ${zoom}`)
    assert.equal(indicatorData(history.bars, 'volume', zoom, 2).points.length, zoom, `Volume missing points at zoom ${zoom}`)
  }
})
