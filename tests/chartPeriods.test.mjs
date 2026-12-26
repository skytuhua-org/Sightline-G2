import test from 'node:test'
import assert from 'node:assert/strict'
import {
  barSizes, chartPeriods, resolveBarSizeChange, resolvePeriodChange,
  visibleBarCount, zoomInBars, zoomOutBars
} from '../src/chartPeriods.ts'
import { intervals, labels, stockHistory } from '../src/market.ts'
import { indicatorData } from '../src/indicators.ts'

test('every time period maps to a crisp default bar size and supports >48 bars', () => {
  assert.deepEqual(chartPeriods.map(p => p.key), ['1D', '5D', '1M', '3M', '6M', '1Y', '5Y'])
  assert.deepEqual(barSizes.map(b => b.label), ['1m', '5m', '15m', '1h', '1D', '1W', '1M'])
  assert.deepEqual(labels, ['1m', '5m', '15m', '1h', '1D', '1W', '1M'])
  assert.deepEqual(intervals, [1, 5, 15, 60, 1440, 10080, 43200])

  assert.deepEqual(resolvePeriodChange('1D'), { period: '1D', minutes: 5 })
  assert.deepEqual(resolvePeriodChange('5D'), { period: '5D', minutes: 15 })
  assert.deepEqual(resolvePeriodChange('1M'), { period: '1M', minutes: 60 })
  assert.deepEqual(resolvePeriodChange('3M'), { period: '3M', minutes: 1440 })
  assert.deepEqual(resolvePeriodChange('6M'), { period: '6M', minutes: 1440 })
  assert.deepEqual(resolvePeriodChange('1Y'), { period: '1Y', minutes: 1440 })
  assert.deepEqual(resolvePeriodChange('5Y'), { period: '5Y', minutes: 10080 })

  assert.equal(visibleBarCount('1D', 5), 78)
  assert.equal(visibleBarCount('1D', 1), 390)
  assert.equal(visibleBarCount('5D', 15), 130)
  assert.equal(visibleBarCount('1M', 60), 150)
  assert.equal(visibleBarCount('3M', 1440), 63)
  assert.equal(visibleBarCount('6M', 1440), 126)
  assert.equal(visibleBarCount('1Y', 1440), 252)
  assert.equal(visibleBarCount('5Y', 10080), 260)
})

test('zoomInBars and zoomOutBars step smoothly between 8 bars and full period bars', () => {
  const z1 = zoomInBars(252)
  assert.equal(z1, 126)
  const z2 = zoomInBars(z1)
  assert.equal(z2, 63)
  const z3 = zoomInBars(z2)
  assert.equal(z3, 32)
  const z4 = zoomInBars(z3)
  assert.equal(z4, 16)
  const z5 = zoomInBars(z4)
  assert.equal(z5, 8)
  assert.equal(zoomInBars(z5), 8, 'clamps at 8 bars minimum')

  assert.equal(zoomOutBars(8, 252), 16)
  assert.equal(zoomOutBars(16, 252), 32)
  assert.equal(zoomOutBars(32, 252), 64)
  assert.equal(zoomOutBars(64, 252), 128)
  assert.equal(zoomOutBars(128, 252), 252, 'snaps back to exact full period count')
  assert.equal(zoomOutBars(252, 252), 252)
})

test('changing bar size keeps compatible period or snaps to natural period when incompatible', () => {
  assert.deepEqual(resolveBarSizeChange('1D', 1), { period: '1D', minutes: 1 })
  assert.deepEqual(resolveBarSizeChange('1D', 15), { period: '1D', minutes: 15 })
  assert.deepEqual(resolveBarSizeChange('1Y', 10080), { period: '1Y', minutes: 10080 })
  assert.deepEqual(resolveBarSizeChange('5Y', 43200), { period: '5Y', minutes: 43200 })

  assert.deepEqual(resolveBarSizeChange('5Y', 1), { period: '1D', minutes: 1 })
  assert.deepEqual(resolveBarSizeChange('5Y', 5), { period: '5D', minutes: 5 })
  assert.deepEqual(resolveBarSizeChange('1D', 10080), { period: '5Y', minutes: 10080 })
  assert.deepEqual(resolveBarSizeChange('1D', 1440), { period: '6M', minutes: 1440 })
})

test('stockHistory supports weekly/monthly timeframes and retains 252+ daily bars plus SMA 20 warm-up', async t => {
  const rawBars = Array.from({ length: 300 }, (_, i) => ({
    timestamp: new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString(),
    open: String(100 + i * 0.2),
    high: String(103 + i * 0.2),
    low: String(99 + i * 0.2),
    close: String(101 + i * 0.2),
    volume: String(50000 + i * 100)
  }))
  t.mock.method(globalThis, 'fetch', async url => {
    const tf = new URL(url).searchParams.get('timeframe')
    return Response.json({ data: { symbol: 'AAPL', currency: 'USD', timeframe: tf, bars: rawBars } })
  })

  const daily = await stockHistory('AAPL', 1440, new AbortController().signal)
  assert.ok(daily.bars.length >= 272, `expected >=272 daily bars for 1Y + SMA20, got ${daily.bars.length}`)
  assert.equal(indicatorData(daily.bars, 'sma', 252, 2).points.length, 252)
  assert.equal(indicatorData(daily.bars, 'rsi', 252, 2).points.length, 252)
  assert.equal(indicatorData(daily.bars, 'sma', 16, 2).points.length, 16)

  const weekly = await stockHistory('AAPL', 10080, new AbortController().signal)
  assert.ok(weekly.bars.length >= 280)
  assert.equal(indicatorData(weekly.bars, 'sma', 260, 2).points.length, 260)

  const monthly = await stockHistory('AAPL', 43200, new AbortController().signal)
  assert.ok(monthly.bars.length > 60)
})
