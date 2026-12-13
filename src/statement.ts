import Papa from 'papaparse'
import stocks from '../ibkr-symbols.json' with { type: 'json' }

export type Amount = number | null
export interface Holding {
  symbol: string
  name: string
  currency: string
  exchange?: string
  contractId: number | null
  quantity: number
  price: Amount
  value: Amount
  average: Amount
  unrealized: Amount
  realized: Amount
}
export interface Portfolio {
  accounts: { key: string, label: string }[]
  selected: string
  currency: string
  asOf: number
  period?: string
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

export function hasUSChart(row: Holding) {
  if (row.currency !== 'USD' || !/^[A-Z][A-Z0-9.-]{0,11}$/.test(row.symbol)) return false
  return row.exchange ? usListings.has(row.exchange) : !!row.contractId && stocks.includes(row.symbol)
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
  const result: Portfolio = {
    accounts: [], selected: '', currency: '', asOf: 0, holdings: [],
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
      const symbol = field('Symbol')
      listings.set(symbol, listings.has(symbol) ? '' : field('Listing Exch'))
    }
    if (section === 'Statement' && label === 'Period') result.period = value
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
    if (section === 'Realized & Unrealized Performance Summary' && /^Total \(All Assets\)/.test(label)) {
      result.realized = amount(field('Realized Total'))
      result.unrealized = amount(field('Unrealized Total'))
    }
    if (section !== 'Open Positions' || label !== 'Summary') continue
    const symbol = field('Symbol')
    const quantity = amount(field('Quantity'))
    if (!symbol || quantity === null) throw Error('Unsupported position format.')
    const holding = {
      symbol, name: symbol, currency: field('Currency'), quantity,
      contractId: null,
      price: amount(field('Close Price')), average: amount(field('Cost Price')),
      value: amount(field('Value')), unrealized: amount(field('Unrealized P/L')), realized: null
    }
    result.holdings.push(holding)
    if (field('Asset Category') === 'Stocks') stockRows.push(holding)
  }
  for (const row of stockRows) {
    if (listings.has(row.symbol)) row.exchange = listings.get(row.symbol)
    else if (stocks.includes(row.symbol)) row.exchange = ['SPY', 'IWM'].includes(row.symbol) ? 'ARCA' : 'NASDAQ'
  }
  if (!result.period || !result.currency || (result.net === null && !result.holdings.length)) {
    throw Error('Choose a single English IBKR Activity Statement CSV with NAV or Open Positions.')
  }
  return result
}
