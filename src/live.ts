import { chartSymbol, hasUSChart, type Portfolio } from './statement.ts'

export interface Price {
  last: number
  previous: number | null
  time: number
}

export function readPrice(data: { c?: number, pc?: number, t?: number }, now = Date.now()): Price | undefined {
  const { c, pc, t } = data
  if (!c || !Number.isFinite(c) || c <= 0 || !t || !Number.isInteger(t) || t <= 0 || t * 1000 > now + 5000) return
  return { last: c, previous: pc && Number.isFinite(pc) && pc > 0 ? pc : null, time: t * 1000 }
}

export function fresh(price: Price | undefined, now = Date.now()): price is Price {
  return !!price && price.time >= now - 120000 && price.time <= now + 5000
}

// Always reprice the original statement. Never compound price changes or mix currencies.
export function estimate(source: Portfolio, prices: ReadonlyMap<string, Price>, now = Date.now()): Portfolio {
  let count = 0
  let delta = 0
  let day = 0
  let open = 0
  let oldest = now
  const holdings = source.holdings.map(row => {
    const price = hasUSChart(row) ? prices.get(chartSymbol(row.symbol)) : undefined
    if (!fresh(price, now)) return row
    count++
    oldest = Math.min(oldest, price.time)
    const value = row.quantity * price.last
    const daily = price.previous === null ? null : row.quantity * (price.last - price.previous)
    const unrealized = row.unrealized !== null && row.price !== null
      ? row.unrealized + row.quantity * (price.last - row.price)
      : row.average !== null ? row.quantity * (price.last - row.average) : null
    delta += row.value !== null ? value - row.value : row.price !== null ? row.quantity * (price.last - row.price) : NaN
    day += daily ?? NaN
    open += unrealized ?? NaN
    return { ...row, price: price.last, value, daily, unrealized, quoteTime: price.time }
  })
  const complete = count > 0 && count === holdings.length && source.currency === 'USD'
  return {
    ...source, holdings, coverage: { count, oldest, complete },
    net: complete && source.net !== null && Number.isFinite(delta) ? source.net + delta : null,
    daily: complete && Number.isFinite(day) ? day : null,
    unrealized: complete && Number.isFinite(open) ? open : null
  }
}

type Update = (prices: ReadonlyMap<string, Price>, status: string) => void
let key = ''
let nextAllowed = 0
let stop = () => {}
const prices = new Map<string, Price>()

export function stopQuotes() { stop() }
export function setKey(value: string) {
  stop()
  prices.clear()
  key = value.trim()
}
export function enabled() { return !!key }

export function watch(symbols: string[], update: Update) {
  stop()
  if (!key) return
  const list = [...new Set(symbols)].filter(s => /^[A-Z][A-Z0-9.-]{0,11}$/.test(s)).slice(0, 50)
  if (!list.length) return update(new Map(), 'No supported US listings.')
  let index = 0
  let status = 'Checking Finnhub…'
  let socket: WebSocket | undefined
  let retry: number
  let pollTimer: number
  let controller: AbortController | undefined
  let polling = false
  let stopped = false
  let dirty = false
  let lastPaint = 0
  function paint() {
    lastPaint = Date.now()
    dirty = false
    const selected = new Map(list.flatMap(symbol => {
      const price = prices.get(symbol)
      return price ? [[symbol, price] as const] : []
    }))
    update(selected, status || (socket?.readyState === 1 ? 'Finnhub stream' : 'Finnhub snapshots'))
  }
  const tick = window.setInterval(() => {
    if (dirty || Date.now() - lastPaint >= 10000) paint()
  }, 2000)
  stop = () => {
    stopped = true
    clearInterval(tick)
    clearTimeout(retry)
    clearTimeout(pollTimer)
    controller?.abort()
    socket?.close()
    stop = () => {}
  }
  function stream() {
    if (stopped) return
    try {
      socket = new WebSocket('wss://ws.finnhub.io?token=' + encodeURIComponent(key))
    } catch { return } // Some hosts allow only HTTPS requests.
    const connection = socket
    connection.onopen = () => {
      if (stopped) return
      for (const symbol of list) connection.send(JSON.stringify({ type: 'subscribe', symbol }))
      dirty = true
    }
    connection.onmessage = event => {
      if (stopped) return
      try {
        const message = JSON.parse(event.data)
        if (message.type === 'error') return connection.close()
        if (message.type !== 'trade' || !Array.isArray(message.data)) return
        for (const { s, p, t } of message.data) {
          if (!list.includes(s) || !Number.isFinite(p) || p <= 0 || !Number.isSafeInteger(t)) continue
          const prior = prices.get(s)
          if (t <= (prior?.time ?? 0) || t > Date.now() + 5000) continue
          prices.set(s, { last: p, time: t, previous: prior?.previous ?? null })
          dirty = true
        }
      } catch { /* Ignore malformed messages. */ }
    }
    connection.onclose = () => {
      if (stopped) return
      dirty = true
      // Don't leave the slow streaming refresh timer in place after a disconnect.
      if (!polling) {
        clearTimeout(pollTimer)
        pollTimer = window.setTimeout(poll, Math.max(0, nextAllowed - Date.now()))
      }
      retry = window.setTimeout(stream, 30000)
    }
  }

  // Seed previous closes and fall back to spaced HTTP quotes if streaming is blocked.
  async function poll() {
    if (stopped || polling) return
    polling = true
    const symbol = list[index++ % list.length]
    controller = new AbortController()
    const timeout = window.setTimeout(() => controller?.abort(), 7000)
    nextAllowed = Date.now() + 1250
    try {
      const url = new URL('https://finnhub.io/api/v1/quote')
      url.searchParams.set('symbol', symbol)
      url.searchParams.set('token', key)
      const response = await fetch(url, {
        signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer'
      })
      if (stopped) return
      if (response.status === 401 || response.status === 403) {
        stop()
        prices.clear()
        status = 'Check your Finnhub API key and quote access.'
        paint()
        return
      }
      if (response.status === 429) {
        nextAllowed = Date.now() + Math.max(61, Number(response.headers.get('Retry-After')) || 0) * 1000
        status = 'Finnhub request limit reached. Waiting to retry.'
      } else {
        if (!response.ok) throw Error()
        const price = readPrice(await response.json())
        if (stopped) return
        const prior = prices.get(symbol)
        if (price) prices.set(symbol, prior && prior.time > price.time
          ? { ...prior, previous: price.previous } : price)
        status = ''
      }
    } catch {
      if (stopped) return
      status = 'Quote request failed. Retrying.'
    } finally {
      polling = false
      clearTimeout(timeout)
    }
    dirty = true
    const cycle = socket?.readyState === 1 ? 60000 : 5000
    const delay = index < list.length ? 0 : cycle / list.length
    pollTimer = window.setTimeout(poll, Math.max(delay, nextAllowed - Date.now()))
  }
  paint()
  stream()
  pollTimer = window.setTimeout(poll, Math.max(0, nextAllowed - Date.now()))
}
