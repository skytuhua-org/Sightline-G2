import type { UTCTimestamp } from 'lightweight-charts'

export const intervals = [1, 5, 15, 60, 1440]
export const labels = ['1m', '5m', '15m', '1h', '1D']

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

export const historyBarLimit = 80

export async function stockHistory(symbol: string, minutes: number, signal: AbortSignal) {
  const frame = new Map([[1, '1min'], [5, '5min'], [15, '15min'], [60, '1hour'], [1440, '1day']]).get(minutes)
  if (!frame || !/^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol)) throw Error('Unsupported US stock or interval.')
  const today = new Date()
  const days = minutes === 1440 ? 160 : minutes === 60 ? 14 : 7
  const start = new Date(today.getTime() - days * 86400000)
  const params = new URLSearchParams({
    timeframe: frame, limit: '1000', start: start.toISOString().slice(0, 10), end: today.toISOString().slice(0, 10)
  })
  const url = 'https://fintable.io/api/v2/prices/' + symbol + '/history?'
  let data
  // Minute charts need only the latest session. Query the current day directly instead
  // of paying for a broad capped scan before the same narrow request on every refresh.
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
    if (!data) throw Error('Recent minute bars unavailable. Choose another interval.')
  } else {
    const response = await fetch(url + params, { signal, redirect: 'error', referrerPolicy: 'no-referrer' })
    if (!response.ok) throw Error('Fintable history unavailable for this symbol. Try another interval.')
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
