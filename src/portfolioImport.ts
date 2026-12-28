import { parseBrokerCsv, type ColumnMapping } from './brokers.ts'
import { parseStatement, type Amount, type Holding, type Portfolio, type PortfolioSource } from './statement.ts'

const ibkrActivityRow = /^[ \t]*"?(Statement|Account Information|Net Asset Value|Open Positions|Realized & Unrealized Performance Summary|Financial Instrument Information)"?[ \t]*,[ \t]*"?(Header|Data)"?(?:[ \t]*,|[ \t]*\r?$)/m

export function isIbkrActivityCsv(text: string) {
  return ibkrActivityRow.test(text.replace(/^\uFEFF/, ''))
}

export function parseCsvImport(text: string): Portfolio {
  return isIbkrActivityCsv(text) ? parseStatement(text) : parseBrokerCsv(text)
}

const zipArchiveSignatures = ['PK\u0003\u0004', 'PK\u0005\u0006', 'PK\u0007\u0008']

export function hasZipArchiveSignature(text: string) {
  return zipArchiveSignatures.some(signature => text.startsWith(signature))
}

// D0 CF 11 E0 is the fixed prefix of the OLE2 compound-file signature used by
// legacy binary .xls workbooks. Inspect bytes before any lossy text decoding.
export function hasOle2CompoundFileSignature(bytes: ArrayBuffer | Uint8Array) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return view.length >= 4 && view[0] === 0xd0 && view[1] === 0xcf && view[2] === 0x11 && view[3] === 0xe0
}

export function labelFlexPortfolio(data: Portfolio): Portfolio {
  return {
    ...data,
    source: { broker: 'ibkr', label: 'IBKR Flex snapshot', kind: 'positions', estimated: false }
  }
}

export function portfolioSourceLabel(data: Portfolio) {
  return data.source?.label || 'Imported portfolio'
}

export function portfolioContext(data: Portfolio) {
  return [portfolioSourceLabel(data), data.currency, data.period].filter(Boolean).join(' · ')
}

function plainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function ownData(object: Record<string, unknown>, key: string) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key)
  if (!descriptor) return { missing: true as const, value: undefined }
  if (!('value' in descriptor)) throw Error('Accessor properties are not trusted.')
  return { missing: false as const, value: descriptor.value as unknown }
}

function hasOwn(object: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function field(object: Record<string, unknown>, key: string) {
  const result = ownData(object, key)
  return result.missing ? undefined : result.value
}

function text(value: unknown, maximum: number, required: boolean) {
  if (typeof value !== 'string') throw Error('Expected text.')
  const clean = value.trim()
  if (clean.length > maximum || /[\r\n\0]/.test(clean)) throw Error('Unsafe text.')
  if (required && !clean) throw Error('Missing text.')
  return clean
}

function amount(value: unknown, nonnegative = false): Amount {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('Expected an amount.')
  if (nonnegative && value < 0) throw Error('Negative amount.')
  return value
}

function optionalText(row: Record<string, unknown>, key: 'assetClass' | 'exchange' | 'realizedCurrency', maximum: number) {
  const value = field(row, key)
  if (value === undefined) return undefined
  return text(value, maximum, false)
}

function cleanSource(input: unknown): PortfolioSource {
  if (!plainObject(input)) throw Error('Malformed source.')
  const broker = text(field(input, 'broker'), 64, true)
  const label = text(field(input, 'label'), 120, true)
  const kind = field(input, 'kind')
  if (kind !== 'positions' && kind !== 'transactions') throw Error('Malformed source kind.')
  const estimated = field(input, 'estimated')
  if (estimated !== undefined && typeof estimated !== 'boolean') throw Error('Malformed source estimate flag.')
  const source: PortfolioSource = { broker, label, kind }
  if (estimated !== undefined) source.estimated = estimated
  return source
}

function cleanHolding(input: unknown): Holding {
  if (!plainObject(input)) throw Error('Malformed holding.')
  const symbol = text(field(input, 'symbol'), 128, true)
  const rawName = field(input, 'name')
  const name = text(typeof rawName === 'string' ? rawName.replace(/\s+/g, ' ') : rawName, 512, true)
  const currency = text(field(input, 'currency'), 3, false)
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw Error('Malformed currency.')
  const quantityValue = field(input, 'quantity')
  if (typeof quantityValue !== 'number' || !Number.isFinite(quantityValue)) {
    throw Error('Malformed quantity.')
  }
  const price = amount(field(input, 'price'), true)
  const value = amount(field(input, 'value'))
  const average = amount(field(input, 'average')) // IBKR can report a small negative cost on a short option.
  const unrealized = amount(field(input, 'unrealized'))
  const realized = amount(field(input, 'realized'))
  const holding: Holding = { symbol, name, currency, quantity: quantityValue, price, value, average, unrealized, realized }

  const assetClass = optionalText(input, 'assetClass', 32)
  if (assetClass !== undefined) holding.assetClass = assetClass
  const exchange = optionalText(input, 'exchange', 64)
  if (exchange !== undefined) holding.exchange = exchange
  const usListing = field(input, 'usListing')
  if (usListing !== undefined) {
    if (typeof usListing !== 'boolean') throw Error('Malformed US-listing flag.')
    holding.usListing = usListing
  }
  const realizedCurrency = optionalText(input, 'realizedCurrency', 3)
  if (realizedCurrency !== undefined) {
    if (!/^[A-Z]{3}$/.test(realizedCurrency) || realized === null) throw Error('Malformed realized currency.')
    holding.realizedCurrency = realizedCurrency
  }
  return holding
}

export interface StoredPortfolioValidation {
  portfolio: Portfolio | undefined
  droppedHoldings: number
}

export function validateStoredPortfolioDetailed(input: unknown): StoredPortfolioValidation {
  try {
    if (!plainObject(input)) return { portfolio: undefined, droppedHoldings: 0 }
    // Coverage exists only on live quote-estimated views. Never launder those
    // portfolio totals back into an authoritative stored report.
    if (hasOwn(input, 'coverage')) throw Error('Quote-estimated portfolio cannot be restored.')
    const currencyValue = text(field(input, 'currency'), 3, false)
    if (currencyValue && !/^[A-Z]{3}$/.test(currencyValue)) throw Error('Malformed currency.')
    const period = text(field(input, 'period'), 120, false)
    const holdingsValue = field(input, 'holdings')
    if (!Array.isArray(holdingsValue)) throw Error('Malformed holdings.')
    const holdings: Holding[] = []
    let droppedHoldings = 0
    for (const row of holdingsValue) {
      try {
        // Holding-level daily and quoteTime are likewise quote-only metadata.
        // Their price, value and unrealized companions are not report truth.
        if (plainObject(row) && (hasOwn(row, 'daily') || hasOwn(row, 'quoteTime'))) {
          throw Error('Quote-estimated holding cannot be restored.')
        }
        holdings.push(cleanHolding(row))
      } catch {
        // One corrupted or quote-tainted row must not discard valid positions or crash startup.
        droppedHoldings++
      }
    }
    const portfolio: Portfolio = {
      currency: currencyValue,
      period,
      holdings,
      net: amount(field(input, 'net')),
      daily: amount(field(input, 'daily')),
      unrealized: amount(field(input, 'unrealized')),
      realized: amount(field(input, 'realized')),
      cash: amount(field(input, 'cash')),
      buyingPower: amount(field(input, 'buyingPower')),
      available: amount(field(input, 'available')),
      excess: amount(field(input, 'excess')),
      margin: amount(field(input, 'margin'))
    }
    const source = field(input, 'source')
    if (source !== undefined) portfolio.source = cleanSource(source)
    return { portfolio, droppedHoldings }
  } catch {
    return { portfolio: undefined, droppedHoldings: 0 }
  }
}

export function validateStoredPortfolio(input: unknown): Portfolio | undefined {
  return validateStoredPortfolioDetailed(input).portfolio
}

export function portfolioForStorage(data: Portfolio): Portfolio {
  const clean = validateStoredPortfolio(data)
  if (!clean) throw Error('Portfolio data cannot be saved safely.')
  return clean
}

const mappingNames: Record<keyof ColumnMapping, string[]> = {
  symbol: ['Symbol', 'Ticker'],
  quantity: ['Quantity', 'Qty', 'Shares'],
  price: ['Price', 'Last Price', 'Current Price', 'Mark Price', 'Close Price', 'Last'],
  value: ['Value', 'Market Value', 'Current Value', 'Mkt Val', 'Position Value'],
  average: ['Average Cost', 'Average Cost Basis', 'Cost Basis Per Share', 'Cost Price', 'Avg Cost'],
  name: ['Name', 'Description'],
  currency: ['Currency', 'CCY']
}

function exactHeader(headers: string[], names: string[]) {
  const matches = headers.filter(header => names.some(name => header.trim().toLowerCase() === name.toLowerCase()))
  return matches.length === 1 ? matches[0] : undefined
}

export function suggestedMapping(headers: string[]): Partial<ColumnMapping> {
  const mapping: Partial<ColumnMapping> = {}
  for (const key of Object.keys(mappingNames) as (keyof ColumnMapping)[]) {
    const match = exactHeader(headers, mappingNames[key])
    if (match) mapping[key] = match
  }
  return mapping
}
