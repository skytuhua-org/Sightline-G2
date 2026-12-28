import type { UTCTimestamp } from 'lightweight-charts'

export const intervals = [1, 5, 15, 60, 1440, 10080, 43200]
export const labels = ['1m', '5m', '15m', '1h', '1D', '1W', '1M']
// Keep up to 420 bars (supports 390 full-session 1m/5m bars or 260 5Y weekly bars + >=20 indicator warm-up bars).
export const historyBarLimit = 420

export interface Candle {
  time: UTCTimestamp
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

interface StockBar {
  timestamp: string
  open: string
  high: string
  low: string
  close: string
  volume?: string | number
}

function readVolume(value: unknown) {
  if (typeof value === 'string' && value.trim()) value = Number(value)
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

const timeframeByMinutes = new Map<number, string>([
  [1, '1min'],
  [5, '5min'],
  [15, '15min'],
  [60, '1hour'],
  [1440, '1day'],
  [10080, '1week'],
  [43200, '1month']
])

function lookbackDays(minutes: number) {
  switch (minutes) {
    case 1: return 7
    case 5: return 10
    case 15: return 30
    case 60: return 30
    case 1440: return 450
    case 10080: return 2000
    case 43200: return 3650
    default: return 30
  }
}

type History = Awaited<ReturnType<typeof stockHistory>>
const recent = new Map<string, { until: number, history: History }>()

// Swiping back to a stock should not wait for the same bars again. Shorter than the minute refresh.
export async function recentHistory(symbol: string, minutes: number, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const key = symbol + ' ' + minutes
  const saved = recent.get(key)
  if (saved && saved.until > Date.now()) return saved.history
  const history = await stockHistory(symbol, minutes, signal)
  for (const [old, { until }] of recent) if (until <= Date.now()) recent.delete(old)
  recent.set(key, { until: Date.now() + 50_000, history })
  return history
}

export async function stockHistory(symbol: string, minutes: number, signal?: AbortSignal, days = lookbackDays(minutes)) {
  const frame = timeframeByMinutes.get(minutes)
  if (!frame || !/^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol)) throw Error('Unsupported US stock or interval.')
  const today = new Date()
  const start = new Date(today.getTime() - days * 86400000)
  const params = new URLSearchParams({
    timeframe: frame, limit: '1000', start: start.toISOString().slice(0, 10), end: today.toISOString().slice(0, 10)
  })
  const url = 'https://fintable.io/api/v2/prices/' + symbol + '/history?'
  let data
  // Minute charts need only the latest session (~390 bars, well under Fintable's 1000-bar cap).
  if (minutes === 1) {
    for (let offset = 0; offset < days; offset++) {
      const date = new Date(today.getTime() - offset * 86400000).toISOString().slice(0, 10)
      params.set('start', date)
      params.set('end', date)
      const response = await fetch(url + params, { signal, redirect: 'error', referrerPolicy: 'no-referrer' })
      if (response.status === 404) continue
      if (!response.ok) throw Error('Fintable minute bars unavailable.')
      data = (await response.json()).data
      if (data?.bars?.length >= 2) break
      data = undefined
    }
    if (!data) throw Error('Recent minute bars unavailable. Choose another bar size.')
  } else {
    const response = await fetch(url + params, { signal, redirect: 'error', referrerPolicy: 'no-referrer' })
    if (!response.ok) throw Error('Fintable history unavailable for this symbol. Try another bar size.')
    data = (await response.json()).data
  }
  if (data?.symbol !== symbol || data.timeframe !== frame || data.currency !== 'USD' || !Array.isArray(data.bars)) {
    throw Error('Unexpected stock history response.')
  }
  let previous = 0
  const bars: Candle[] = data.bars.slice(-historyBarLimit).map((row: StockBar) => {
    const time = Math.floor(Date.parse(row.timestamp) / 1000) as UTCTimestamp
    const [open, high, low, close] = [row.open, row.high, row.low, row.close].map(Number)
    if (![time, open, high, low, close].every(Number.isFinite) || time <= previous ||
        low <= 0 || low > Math.min(open, close) || high < Math.max(open, close)) {
      throw Error('Invalid Fintable bar.')
    }
    previous = time
    return { time, open, high, low, close, volume: readVolume(row.volume) }
  })
  if (bars.length < 2) throw Error('No recent bars for this stock.')
  return { bars, source: 'Fintable · IEX history' }
}
