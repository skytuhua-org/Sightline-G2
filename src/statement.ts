import Papa from 'papaparse'
import stocks from '../ibkr-symbols.json' with { type: 'json' }

export type Amount = number | null
export interface Holding {
  symbol: string
  daily?: Amount
  quoteTime?: number
  assetClass?: string
  name: string
  currency: string
  exchange?: string
  usListing?: boolean
  quantity: number
  price: Amount
  value: Amount
  average: Amount
  unrealized: Amount
  realized: Amount
  realizedCurrency?: string
}
export interface PortfolioSource {
  broker: string
  label: string
  kind: 'positions' | 'transactions'
  estimated?: boolean
}
export interface Portfolio {
  coverage?: { count: number, oldest: number, complete: boolean }
  source?: PortfolioSource
  currency: string
  period: string
  holdings: Holding[]
  net: Amount
  daily: Amount
  unrealized: Amount
  realized: Amount
  cash: Amount
  buyingPower: Amount
  available: Amount
  excess: Amount
  margin: Amount
}

const usListings = new Set(['NYSE', 'NASDAQ', 'ARCA', 'AMEX', 'BATS', 'NYSEARCA', 'IEX', 'ISLAND', 'NASDAQ.NMS'])

export function chartSymbol(symbol: string) {
  return symbol.replace(/^([A-Z]+) ([A-Z])$/, '$1.$2')
}

export function hasUSChart(row: Holding) {
  if (row.assetClass !== undefined && row.assetClass !== 'STK') return false
  if (row.currency !== 'USD' || !/^[A-Z][A-Z0-9.-]{0,11}$/.test(chartSymbol(row.symbol))) return false
  if (row.exchange) return usListings.has(row.exchange)
  return row.usListing === true
}

function amount(raw: string) {
  if (!raw?.trim()) return null
  const value = Number(raw.replaceAll(',', '').replace(/^\((.*)\)$/, '-$1'))
  return Number.isFinite(value) ? value : null
}

export function parseStatement(text: string): Portfolio {
  const { data, errors } = Papa.parse<string[]>(text, { delimiter: ',', skipEmptyLines: true })
  if (errors.length) throw Error('Check the CSV format and export again.')
  const headers = new Map<string, string[]>()
  const listings = new Map<string, string>()
  const stockRows: Holding[] = []
  const realized = new Map<string, Amount>()
  const summaries = new Set<string>()
  const lots = new Set<string>()
  const result: Portfolio = {
    source: { broker: 'ibkr', label: 'IBKR Activity Statement', kind: 'positions', estimated: false },
    period: '', currency: '', holdings: [],
    net: null, daily: null, unrealized: null, realized: null, cash: null,
    buyingPower: null, available: null, excess: null, margin: null
  }
  let account = ''
  for (const row of data) {
    const [section, type, label, value] = row
    if (type === 'Header') headers.set(section, row)
    if (type !== 'Data') continue
    const columns = headers.get(section) ?? []
    const field = (name: string) => row[columns.indexOf(name)]
    if (section === 'Financial Instrument Information' && label === 'Stocks') {
      for (const name of (field('Symbol') ?? '').split(',')) {
        const symbol = chartSymbol(name.trim())
        const exchange = field('Listing Exch')
        if (!listings.has(symbol)) listings.set(symbol, exchange)
        else if (listings.get(symbol) !== exchange) listings.set(symbol, '')
      }
    }
    if (section === 'Statement' && label === 'Period') {
      if (result.period) throw Error('Import one statement at a time.')
      result.period = value
    }
    if (section === 'Account Information') {
      if (label === 'Base Currency') result.currency = value
      if (label === 'Account') {
        if (account && account !== value) throw Error('Export one account at a time.')
        account = value
      }
    }
    if (section === 'Net Asset Value') {
      if (label === 'Total') result.net = amount(field('Current Total'))
      if (label === 'Cash') result.cash = amount(field('Current Total'))
    }
    if (section === 'Realized & Unrealized Performance Summary') {
      if (/^Total \(All Assets\)/.test(label)) {
        result.realized = amount(field('Realized Total'))
        result.unrealized = amount(field('Unrealized Total'))
      } else if (label === 'Stocks') {
        const symbol = field('Symbol')
        realized.set(symbol, realized.has(symbol) ? null : amount(field('Realized Total')))
      }
    }
    if (section !== 'Open Positions') continue
    const symbol = field('Symbol')
    const currency = field('Currency')
    const key = JSON.stringify([field('Asset Category'), currency, symbol])
    if (label !== 'Summary') {
      if (symbol) lots.add(key)
      continue
    }
    summaries.add(key)
    const quantity = amount(field('Quantity'))
    if (!symbol || !currency || quantity === null) throw Error('Unsupported position format.')
    if (quantity === 0) continue
    const holding = {
      symbol, name: symbol, currency, quantity,
      assetClass: field('Asset Category') === 'Stocks' ? 'STK' : 'OTHER',
      price: amount(field('Close Price')), average: amount(field('Cost Price')),
      value: amount(field('Value')), unrealized: amount(field('Unrealized P/L')), realized: null
    }
    result.holdings.push(holding)
    if (field('Asset Category') === 'Stocks') stockRows.push(holding)
  }
  for (const key of lots) {
    if (!summaries.has(key)) throw Error('Include position summaries in your Activity Statement.')
  }
  const seen = new Set<string>()
  for (const row of stockRows) {
    if (seen.has(row.symbol)) realized.delete(row.symbol)
    seen.add(row.symbol)
  }
  for (const row of stockRows) {
    row.realized = realized.get(row.symbol) ?? null
    if (row.realized !== null) row.realizedCurrency = result.currency
    const symbol = chartSymbol(row.symbol)
    if (listings.has(symbol)) row.exchange = listings.get(symbol)
    else if (stocks.includes(row.symbol)) row.usListing = true
  }
  if (!result.period || !result.currency || (result.net === null && !result.holdings.length)) {
    throw Error('Choose a single English IBKR Activity Statement CSV with NAV or Open Positions.')
  }
  return result
}
