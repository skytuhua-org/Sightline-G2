import symbols from '../ibkr-symbols.json' with { type: 'json' }
import type { Holding, Portfolio } from './statement.ts'
import { fetchStockQuotes, lookupStockEntry, type StockQuote } from './stocks.ts'

const refreshDelay = 300_000
const retryDelay = 30_000

// Shown until the user has a portfolio of their own. One share of each, with no invented cost or cash.
export function buildDefaultPortfolio(quotes: ReadonlyMap<string, StockQuote> = new Map()): Portfolio {
  const holdings: Holding[] = symbols.map(symbol => {
    const quote = quotes.get(symbol)
    const price = quote?.price ?? null
    return {
      symbol, name: lookupStockEntry(symbol)?.name ?? symbol, currency: 'USD', assetClass: 'STK', usListing: true,
      quantity: 1, price, value: price, average: null, unrealized: null, realized: null,
      daily: quote?.previousClose != null ? quote.price - quote.previousClose : null
    }
  })
  const total = (key: 'value' | 'daily') => holdings.every(row => row[key] != null)
    ? holdings.reduce((sum, row) => sum + row[key]!, 0) : null
  return {
    source: { broker: 'default', label: 'Default portfolio', kind: 'positions' },
    currency: 'USD', period: '', holdings, net: total('value'), daily: total('daily'),
    unrealized: null, realized: null, cash: null, buyingPower: null, available: null, excess: null, margin: null
  }
}

export function defaultPortfolio(changed: () => void) {
  let data = buildDefaultPortfolio()
  let day = ''
  let next = 0
  let timer: number | undefined
  let request: AbortController | undefined

  function stop() {
    clearTimeout(timer)
    request?.abort()
    request = undefined
  }

  async function start() {
    stop()
    const wait = next - Date.now()
    if (wait > 0) {
      timer = window.setTimeout(start, wait)
      return
    }
    const controller = new AbortController()
    request = controller
    const timeout = window.setTimeout(() => controller.abort(), 12_000)
    let quotes: Map<string, StockQuote> | undefined
    try {
      quotes = await fetchStockQuotes(symbols, controller.signal)
    } catch {
      // Keep showing the last prices. The next round tries again.
    }
    clearTimeout(timeout)
    if (request !== controller) return
    next = Date.now() + (quotes ? refreshDelay : retryDelay)
    timer = window.setTimeout(start, next - Date.now())
    if (!quotes) return
    data = buildDefaultPortfolio(quotes)
    day = [...quotes.values()].map(quote => quote.day).sort()[0] ?? ''
    changed()
  }

  return { start, stop, get data() { return data }, get day() { return day } }
}
