import type { Candle } from './market.ts'
import type { Indicator } from './indicators.ts'
import { chartFrame } from './display.ts'

export function chartCacheKey(input: {
  bars: Candle[], market: string, period: string, minutes: number, style: string, count: number,
  currency?: string, indicator: Indicator, basis?: number
}) {
  const bars = input.bars.map(bar =>
    [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume ?? ''].join(',')
  ).join(';')
  return JSON.stringify([
    input.market, input.period, input.minutes, input.style, input.count,
    input.currency ?? '', input.indicator, input.basis ?? '', bars
  ])
}

// Keep the last few immutable chart frames. Toggling style/zoom and returning to
// byte-identical inputs then reuses the exact canvas object, avoiding both another
// Lightweight Charts render and another four PNG tile encodes in the BLE path.
export function cachedChartFrame(input: Parameters<typeof chartCacheKey>[0]) {
  const key = chartCacheKey(input)
  const cached = chartFrames.get(key)
  if (cached) {
    chartFrames.delete(key)
    chartFrames.set(key, cached)
    return cached
  }
  const frame = chartFrame(input.bars, input.market, input.period, input.minutes, input.style,
    input.count, input.currency, input.indicator, input.basis)
  chartFrames.set(key, frame)
  while (chartFrames.size > 4) chartFrames.delete(chartFrames.keys().next().value!)
  return frame
}

const chartFrames = new Map<string, HTMLCanvasElement>()
