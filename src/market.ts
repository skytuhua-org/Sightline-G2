import type { UTCTimestamp } from 'lightweight-charts'

export const markets = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA', 'LINK', 'LTC']
export const intervals = [1, 5, 15, 60, 240, 1440]
export const labels = ['1m', '5m', '15m', '1h', '4h', '1D']

export interface Candle {
  time: UTCTimestamp
  open: number
  high: number
  low: number
  close: number
}

interface History {
  bars: Candle[]
  delayed: boolean | null
  frozen: boolean
}

export async function loadMarket(ibkr: boolean, symbol: string, minutes: number, signal: AbortSignal) {
  if (!ibkr) {
    const response = await fetch(marketUrl(symbol, minutes), { signal, cache: 'no-store' })
    if (!response.ok) throw Error('Kraken unavailable')
    return { bars: candles(await response.json(), minutes), source: 'Kraken' }
  }
  const response = await fetch('./ibkr/' + symbol + '/' + minutes, {
    signal, cache: 'no-store', headers: { 'X-Sightline': 'chart' }
  })
  if (response.status === 503) throw Error((await response.json()).error)
  if (!response.ok) throw Error('Reconnect to the Sightline desktop app.')
  const { bars, delayed, frozen }: History = await response.json()
  const flags = ['IBKR']
  if (frozen) flags.push('frozen')
  if (delayed) flags.push('delayed')
  if (delayed === null) flags.push('delay unknown')
  return { bars, source: flags.join(' · ') }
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
    return { time, open, high, low, close }
  })
  const age = Date.now() / 1000 - previous
  if (age > interval * 60 + 90 || age < -90) throw Error('Stale candles')
  return data
}
