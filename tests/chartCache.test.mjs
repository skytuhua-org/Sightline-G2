import test from 'node:test'
import assert from 'node:assert/strict'
import { chartCacheKey } from '../src/chartCache.ts'

const sampleBars = [
  { time: 1700000000, open: 10, high: 12, low: 9, close: 11, volume: 100 },
  { time: 1700000900, open: 11, high: 13, low: 10, close: 12, volume: 120 }
]

function input(overrides = {}) {
  return {
    bars: sampleBars, market: 'AAPL', period: '5D · 15m', minutes: 15, style: 'candles', count: 24,
    currency: 'USD', indicator: 'none', ...overrides
  }
}

test('chart cache keys are stable only for identical render inputs', () => {
  assert.equal(chartCacheKey(input()), chartCacheKey(input({ bars: structuredClone(sampleBars) })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({ style: 'line' })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({ count: 12 })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({ indicator: 'sma' })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({ period: '5Y · 1W', minutes: 10080 })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({
    bars: [sampleBars[0], { ...sampleBars[1], close: 12.5 }]
  })))
})
