import type { Candle } from './market.ts'

export const indicators = ['none', 'sma', 'rsi', 'volume'] as const
export type Indicator = typeof indicators[number]

function sma(bars: Candle[]) {
  const period = 20
  let sum = 0
  return bars.map(({ close }, i) => {
    sum += close
    if (i >= period) sum -= bars[i - period].close
    return i + 1 >= period ? sum / period : undefined
  })
}

function rsi(bars: Candle[]) {
  const period = 14
  let gain = 0
  let loss = 0
  return bars.map(({ close }, i) => {
    if (i === 0) return
    const change = close - bars[i - 1].close
    // Seed with the mean of 14 changes, then apply Wilder's smoothing.
    const weight = i <= period ? i : period
    gain += (Math.max(change, 0) - gain) / weight
    loss += (Math.max(-change, 0) - loss) / weight
    if (i < period) return
    return gain + loss === 0 ? 50 : 100 * gain / (gain + loss)
  })
}

export function indicatorData(bars: Candle[], indicator: Indicator, count: number, precision: number) {
  if (indicator === 'none') return { label: '', points: [] }

  let values: (number | undefined)[]
  let label: string
  if (indicator === 'sma') {
    values = sma(bars)
    const value = values.at(-1)
    label = 'SMA 20 · ' + (value === undefined ? 'Need 20 bars' : value.toFixed(precision))
  } else if (indicator === 'rsi') {
    values = rsi(bars)
    const value = values.at(-1)
    label = 'RSI 14 · ' + (value === undefined ? 'Need 15 bars' : value.toFixed(1))
  } else {
    values = bars.map(({ volume }) =>
      volume !== undefined && Number.isFinite(volume) && volume >= 0 ? volume : undefined)
    const volume = values.at(-1)?.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 3 })
    label = 'Volume · ' + (volume ?? 'Unavailable')
  }
  const points = values.flatMap((value, i) => {
    if (i < bars.length - count || value === undefined) return []
    return [{ time: bars[i].time, value }]
  })
  return { label, points }
}
