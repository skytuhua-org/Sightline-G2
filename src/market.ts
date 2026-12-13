import type { UTCTimestamp } from 'lightweight-charts'
import type { Holding } from './statement.ts'

export const markets = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA', 'LINK', 'LTC']
export const intervals = [1, 5, 15, 60, 240, 1440]
export const labels = ['1m', '5m', '15m', '1h', '4h', '1D']

export interface Candle {
  time: UTCTimestamp
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

interface History {
  bars: Candle[]
  position?: Pick<Holding, 'contractId' | 'currency' | 'average' | 'quantity'>
  delayed: boolean | null
  frozen: boolean
}

export type Provider = 'stock' | 'ibkr' | 'kraken'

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

export async function stockHistory(symbol: string, minutes: number, signal: AbortSignal) {
  const frame = new Map([[1, '1min'], [5, '5min'], [15, '15min'], [60, '1hour'], [1440, '1day']]).get(minutes)
  if (!frame || !/^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol)) throw Error('Unsupported US stock or interval.')
  const today = new Date()
  const days = minutes === 1440 ? 120 : minutes === 60 ? 14 : 7
  const start = new Date(today.getTime() - days * 86400000)
  const params = new URLSearchParams({
    timeframe: frame, limit: '1000', start: start.toISOString().slice(0, 10), end: today.toISOString().slice(0, 10)
  })
  const url = 'https://fintable.io/api/v2/prices/' + symbol + '/history?'
  let response = await fetch(url + params, { signal })
  if (!response.ok) throw Error('Fintable history unavailable for this symbol. Try another interval.')
  let { data } = await response.json()
  // History is oldest first. Narrow a capped minute window to the latest session.
  if (minutes === 1 && data?.bars?.length === 1000) {
    data = undefined
    for (let offset = 0; offset < days; offset++) {
      const date = new Date(today.getTime() - offset * 86400000).toISOString().slice(0, 10)
      params.set('start', date)
      response = await fetch(url + params, { signal })
      if (response.status === 404) continue
      if (!response.ok) throw Error('Fintable minute bars unavailable.')
      data = (await response.json()).data
      if (data?.bars?.length >= 2 && data.bars.length < 1000) break
      data = undefined
    }
    if (!data) throw Error('Recent minute bars unavailable. Choose another interval.')
  }
  if (data?.symbol !== symbol || data.timeframe !== frame || data.currency !== 'USD' || !Array.isArray(data.bars)) {
    throw Error('Unexpected stock history response.')
  }
  let previous = 0
  const bars: Candle[] = data.bars.slice(-48).map((row: StockBar) => {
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

export async function loadMarket(provider: Provider, symbol: string, minutes: number, signal: AbortSignal, holdingPath?: string) {
  if (provider === 'stock') return stockHistory(symbol, minutes, signal)
  if (provider === 'kraken') {
    const response = await fetch(marketUrl(symbol, minutes), { signal, cache: 'no-store' })
    if (!response.ok) throw Error('Kraken unavailable')
    return { bars: candles(await response.json(), minutes), source: 'Kraken' }
  }
  const response = await fetch((holdingPath || './ibkr/' + symbol) + '/' + minutes, {
    signal, cache: 'no-store', headers: { 'X-Sightline': holdingPath ? 'portfolio' : 'chart' }
  })
  if (response.status === 503 || response.status === 403) throw Error((await response.json()).error)
  if (!response.ok) throw Error('Reconnect to the Sightline desktop app.')
  const { bars, delayed, frozen, position }: History = await response.json()
  const flags = ['IBKR']
  if (frozen) flags.push('frozen')
  if (delayed) flags.push('delayed')
  if (delayed === null) flags.push('delay unknown')
  return { bars, source: flags.join(' · '), position }
}

export function marketUrl(symbol: string, interval: number) {
  const pair = symbol === 'BTC' ? 'XBT' : symbol
  return 'https://api.kraken.com/0/public/OHLC?pair=' + pair + 'USD&interval=' + interval
}

export function candles(payload: { error: string[], result: Record<string, unknown> }, interval: number) {
  if (payload.error.length) throw Error('Market unavailable')
  const rows = Object.values(payload.result).find(Array.isArray)
  if (!rows || rows.length < 2) throw Error('No candles')
  let previous = 0
  const data: Candle[] = rows.slice(-48).map(row => {
    const [time, open, high, low, close] = row.slice(0, 5).map(Number)
    if (![time, open, high, low, close].every(Number.isFinite) || time <= previous ||
        low <= 0 || low > Math.min(open, close) || high < Math.max(open, close)) {
      throw Error('Invalid candle')
    }
    previous = time
    return { time, open, high, low, close, volume: readVolume(row[6]) }
  })
  const age = Date.now() / 1000 - previous
  if (age > interval * 60 + 90 || age < -90) throw Error('Stale candles')
  return data
}
