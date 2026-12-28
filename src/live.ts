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
  const complete = count === holdings.length && source.currency === 'USD'
  return {
    ...source, holdings, coverage: { count, oldest, complete },
    net: complete && source.net !== null && Number.isFinite(delta) ? source.net + delta : null,
    daily: complete && Number.isFinite(day) ? day : null,
    unrealized: complete && Number.isFinite(open) ? open : null
  }
}

const newYork = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' })
function sameDay(a: number, b: number) {
  // Most trades follow the last one within the hour. Only a longer gap needs the slow check.
  return Math.floor(a / 3_600_000) === Math.floor(b / 3_600_000) || newYork.format(a) === newYork.format(b)
}

type Update = (prices: ReadonlyMap<string, Price>, status: string) => void
let key = ''
let nextAllowed = 0
let stop = () => {}
const prices = new Map<string, Price>()

export function stopQuotes() { stop() }
export function setKey(value: string) {
  const next = value.trim()
  stop()
  prices.clear()
  if (next !== key) nextAllowed = 0
  key = next
}
export function enabled() { return !!key }

function requestQuote(symbol: string, signal: AbortSignal) {
  const url = new URL('https://finnhub.io/api/v1/quote')
  url.searchParams.set('symbol', symbol)
  url.searchParams.set('token', key)
  return fetch(url, { signal, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' })
}

export async function latestPrice(symbol: string, signal: AbortSignal) {
  const response = await requestQuote(symbol, signal)
  const price = response.ok ? readPrice(await response.json()) : undefined
  if (!fresh(price)) throw Error('No recent quote for ' + symbol)
  return price
}

export function watch(symbols: string[], update: Update) {
  stop()
  if (!key) return
  const list = [...new Set(symbols)].filter(s => /^[A-Z][A-Z0-9.-]{0,11}$/.test(s)).slice(0, 50)
  if (!list.length) return update(new Map(), 'No supported US listings.')
  const queue = [...list]
  let polls = 0
  let failures = 0
  let status = 'Checking Finnhub…'
  let socket: WebSocket | undefined
  let retry: number | undefined
  let pollTimer: number | undefined
  let tick: number | undefined
  let controller: AbortController | undefined
  let polling = false
  let stopped = false
  let suspended = false
  let dirty = false
  let lastPaint = 0
  // Symbols that received a valid REST quote with a previous close. Trades
  // cannot supply a previous close, so REST seeding continues until one is known.
  const seeded = new Set<string>()
  function hidden() {
    return typeof document !== 'undefined' && !!document.hidden
  }
  function paint() {
    lastPaint = Date.now()
    dirty = false
    const selected = new Map(list.flatMap(symbol => {
      const price = prices.get(symbol)
      return price ? [[symbol, price] as const] : []
    }))
    update(selected, status || (socket?.readyState === 1 ? 'Finnhub stream' : 'Finnhub snapshots'))
  }
  function startTick() {
    if (tick !== undefined) return
    tick = window.setInterval(() => {
      if (dirty || Date.now() - lastPaint >= 10000) paint()
    }, 2000)
  }
  // Once the stream is open and every symbol is seeded, REST polling adds nothing:
  // trades stream price updates and a symbol without trades has an unchanged quote
  // timestamp anyway, while previous close is static for the whole day.
  function streamSeeded() {
    return socket?.readyState === 1 && list.every(symbol => seeded.has(symbol))
  }
  function suspend() {
    if (suspended) return
    suspended = true
    clearTimeout(retry)
    clearTimeout(pollTimer)
    controller?.abort()
    socket?.close()
    if (tick !== undefined) {
      clearInterval(tick)
      tick = undefined
    }
  }
  function resume() {
    if (!suspended) return
    suspended = false
    startTick()
    dirty = true
    paint()
    if (!socket || socket.readyState >= 2) stream()
    pollTimer = window.setTimeout(poll, Math.max(0, nextAllowed - Date.now()))
  }
  function onvisibility() {
    if (stopped) return
    if (hidden()) suspend()
    else resume()
  }
  const doc = typeof document !== 'undefined' ? document : undefined
  doc?.addEventListener?.('visibilitychange', onvisibility)
  stop = () => {
    stopped = true
    if (tick !== undefined) clearInterval(tick)
    clearTimeout(retry)
    clearTimeout(pollTimer)
    controller?.abort()
    socket?.close()
    doc?.removeEventListener?.('visibilitychange', onvisibility)
    stop = () => {}
  }
  function stream() {
    if (stopped || suspended) return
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
          const today = !!prior && sameDay(prior.time, t)
          prices.set(s, { last: p, time: t, previous: today ? prior.previous : null })
          dirty = true
          // A new day has a new previous close, so ask for it again.
          if (!today && seeded.delete(s)) {
            polls = 0
            resumePolling()
          }
        }
      } catch { /* Ignore malformed messages. */ }
    }
    connection.onclose = () => {
      if (stopped || suspended) return
      dirty = true
      // Don't leave the slow streaming refresh timer in place after a disconnect.
      resumePolling()
      retry = window.setTimeout(stream, 30000)
    }
  }

  function resumePolling() {
    if (polling) return
    clearTimeout(pollTimer)
    pollTimer = window.setTimeout(poll, Math.max(0, nextAllowed - Date.now()))
  }

  // Seed previous closes and fall back to spaced HTTP quotes if streaming is blocked.
  async function poll() {
    if (stopped || polling || suspended || streamSeeded()) return
    polling = true
    // The stream already updates every symbol that has its previous close.
    const next = socket?.readyState === 1 ? queue.findIndex(symbol => !seeded.has(symbol)) : 0
    const [symbol] = queue.splice(next, 1)
    queue.push(symbol)
    polls++
    controller = new AbortController()
    const timeout = window.setTimeout(() => controller?.abort(), 7000)
    nextAllowed = Date.now() + 1250
    try {
      const response = await requestQuote(symbol, controller.signal)
      if (stopped || suspended) return
      if (response.status === 401) {
        key = ''
        stop()
        prices.clear()
        status = 'Check your Finnhub API key and quote access.'
        paint()
        return
      }
      if (response.status === 429) {
        nextAllowed = Date.now() + Math.max(61, Number(response.headers.get('Retry-After')) || 0) * 1000
        status = 'Finnhub request limit reached. Waiting to retry.'
      } else if (response.status === 403) {
        seeded.add(symbol) // The key works but does not cover this symbol.
        status = ''
      } else {
        if (!response.ok) throw Error()
        failures = 0
        const price = readPrice(await response.json())
        if (stopped || suspended) return
        const prior = prices.get(symbol)
        if (price) {
          // Before the open the quote still describes the last session, which ended at today's previous close.
          const previous = !prior || prior.time <= price.time || sameDay(prior.time, price.time) ? price.previous : price.last
          prices.set(symbol, prior && prior.time > price.time ? { ...prior, previous } : price)
          if (previous !== null) seeded.add(symbol)
        }
        status = ''
      }
    } catch {
      if (stopped || suspended) return
      failures++
      status = 'Quote request failed. Retrying.'
    } finally {
      polling = false
      clearTimeout(timeout)
    }
    dirty = true
    if (suspended || streamSeeded()) return
    const cycle = socket?.readyState === 1
      ? 60000 / list.filter(symbol => !seeded.has(symbol)).length : 5000 / list.length
    const backoff = failures ? Math.min(60000, 1250 * 2 ** failures) : 0
    pollTimer = window.setTimeout(poll, Math.max(polls < list.length ? 0 : cycle, backoff, nextAllowed - Date.now()))
  }
  paint()
  if (hidden()) {
    suspended = true
  } else {
    startTick()
    stream()
    pollTimer = window.setTimeout(poll, Math.max(0, nextAllowed - Date.now()))
  }
}
