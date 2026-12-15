import test from 'node:test'
import assert from 'node:assert/strict'
import { chartCacheKey } from '../src/chartCache.ts'

const bars = [
  { time: 1000, open: 10, high: 12, low: 9, close: 11 },
  { time: 1060, open: 11, high: 13, low: 10, close: 12, volume: 50 }
]

function input(overrides = {}) {
  return {
    bars, market: 'AAPL', period: '5m', minutes: 5, style: 'candlestick', count: 24,
    currency: 'USD', indicator: 'none', basis: undefined, ...overrides
  }
}

test('chart cache keys are stable only for identical render inputs', () => {
  assert.equal(chartCacheKey(input()), chartCacheKey(input()))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({ style: 'line' })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({ count: 12 })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({ indicator: 'sma' })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({ basis: 10.5 })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({
    bars: [...bars.slice(0, -1), { ...bars.at(-1), close: 12.01 }]
  })))
  assert.notEqual(chartCacheKey(input()), chartCacheKey(input({
    bars: [...bars.slice(0, -1), { ...bars.at(-1), volume: undefined }]
  })))
})
