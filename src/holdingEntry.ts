import { chartSymbol, type Holding, type Portfolio, type PortfolioSource } from './statement.ts'
import { lookupStockEntry, normalizeTicker } from './stocks.ts'

export interface HoldingInput {
  symbol: string
  name?: string
  quantity: number
  price: number
}

const maxQuantity = 1_000_000_000
const maxPrice = 10_000_000

const manualSource: PortfolioSource = { broker: 'manual', label: 'Manual portfolio', kind: 'positions', estimated: false }

function round6(value: number) {
  return Math.round(value * 1_000_000) / 1_000_000
}

// Undefined when a value is unknown or currencies differ, so the caller adjusts the reported total instead.
function totalValue(holdings: Holding[], cash: number | null) {
  if (holdings.some(row => row.value === null || row.currency !== holdings[0].currency)) return undefined
  return round6(holdings.reduce((sum, row) => sum + row.value!, cash ?? 0))
}

function totalUnrealized(holdings: Holding[]) {
  if (holdings.some(row => row.unrealized === null || row.currency !== holdings[0].currency)) return null
  return round6(holdings.reduce((sum, row) => sum + row.unrealized!, 0))
}

export function upsertHolding(
  current: Portfolio | undefined,
  input: HoldingInput,
  date = new Date().toISOString().slice(0, 10)
): Portfolio {
  const symbol = normalizeTicker(input.symbol)
  if (!symbol) throw Error('Enter a valid US stock or ETF ticker.')
  if (!Number.isFinite(input.quantity) || input.quantity <= 0 || input.quantity > maxQuantity) {
    throw Error('Enter a positive share quantity.')
  }
  if (!Number.isFinite(input.price) || input.price <= 0 || input.price > maxPrice) {
    throw Error('Enter a positive share price.')
  }

  const quantity = round6(input.quantity)
  const price = round6(input.price)
  const entryName = input.name?.trim() || lookupStockEntry(symbol)?.name || symbol

  if (!current) {
    const value = round6(quantity * price)
    const holding: Holding = {
      symbol,
      name: entryName,
      currency: 'USD',
      assetClass: 'STK',
      usListing: true,
      quantity,
      price,
      average: price,
      value,
      unrealized: 0,
      realized: null
    }
    return {
      source: { ...manualSource },
      currency: 'USD',
      period: date,
      holdings: [holding],
      net: value,
      daily: null,
      unrealized: 0,
      realized: null,
      cash: null,
      buyingPower: null,
      available: null,
      excess: null,
      margin: null
    }
  }

  const normalizedKey = chartSymbol(symbol)
  const existingIndex = current.holdings.findIndex(row =>
    chartSymbol(row.symbol) === normalizedKey &&
    (row.currency === 'USD' || !row.currency) &&
    (row.assetClass === undefined || row.assetClass === 'STK') &&
    row.quantity > 0
  )

  let addedValue = round6(quantity * price)
  let addedUnrealized = 0
  let nextHoldings: Holding[]
  if (existingIndex >= 0) {
    const prior = current.holdings[existingIndex]
    // A purchase price is not a market price. Only a self-entered portfolio has nothing better to value by.
    const mark = current.source?.label === manualSource.label ? price
      : prior.price ?? (prior.value !== null ? prior.value / prior.quantity : null)
    const mergedQuantity = round6(prior.quantity + quantity)
    const mergedAverage = prior.average !== null
      ? round6((prior.quantity * prior.average + quantity * price) / mergedQuantity)
      : null
    const mergedValue = mark !== null ? round6(mergedQuantity * mark) : null
    const mergedUnrealized = mark !== null && mergedAverage !== null
      ? round6((mark - mergedAverage) * mergedQuantity) : null
    if (mark !== null) {
      addedValue = round6(mergedValue! - (prior.value ?? prior.quantity * mark))
      addedUnrealized = round6(quantity * (mark - price))
    }
    const merged: Holding = {
      ...prior,
      name: prior.name && prior.name !== prior.symbol ? prior.name : entryName,
      currency: 'USD',
      price: mark,
      quantity: mergedQuantity,
      average: mergedAverage,
      value: mergedValue,
      unrealized: mergedUnrealized,
      usListing: prior.exchange ? prior.usListing : true
    }
    delete merged.quoteTime
    delete merged.daily
    nextHoldings = current.holdings.map((row, idx) => idx === existingIndex ? merged : { ...row })
  } else {
    const added: Holding = {
      symbol,
      name: entryName,
      currency: 'USD',
      assetClass: 'STK',
      usListing: true,
      quantity,
      price,
      average: price,
      value: addedValue,
      unrealized: 0,
      realized: null
    }
    nextHoldings = [...current.holdings.map(row => ({ ...row })), added]
  }

  const isManual = current.source?.broker === 'manual'
  const source: PortfolioSource = isManual
    ? { ...current.source! }
    : {
        broker: current.source?.broker ?? 'imported',
        label: (current.source?.label ?? 'Portfolio').replace(/ \+ manual$/, '') + ' + manual',
        kind: current.source?.kind ?? 'positions',
        ...(current.source?.estimated !== undefined ? { estimated: current.source.estimated } : {})
      }

  const net = (isManual ? totalValue(nextHoldings, current.cash) : undefined)
    ?? (current.currency === 'USD' && current.net !== null ? round6(current.net + addedValue) : current.net)

  const unrealized = isManual
    ? totalUnrealized(nextHoldings)
    : (current.currency === 'USD'
        ? totalUnrealized(nextHoldings) ?? (current.unrealized !== null ? round6(current.unrealized + addedUnrealized) : null)
        : current.unrealized)

  const next: Portfolio = {
    source,
    currency: current.currency || 'USD',
    period: isManual ? date : current.period,
    holdings: nextHoldings,
    net,
    daily: current.daily,
    unrealized,
    realized: current.realized,
    cash: current.cash,
    buyingPower: current.buyingPower,
    available: current.available,
    excess: current.excess,
    margin: current.margin
  }
  return next
}

// Pass the index when one symbol may be held in two currencies.
export function removeHolding(current: Portfolio, symbol: string, index?: number): Portfolio | undefined {
  const wanted = chartSymbol(symbol.trim().toUpperCase())
  const at = index ?? current.holdings.findIndex(row => chartSymbol(row.symbol) === (normalizeTicker(wanted) ?? wanted))
  const removed = current.holdings[at]
  if (!removed) return current
  const remaining = current.holdings.filter((_, i) => i !== at).map(row => ({ ...row }))
  if (!remaining.length && current.source?.broker === 'manual' && !current.cash) return undefined

  // There is no exchange rate here, so a total that included another currency becomes unknown.
  // A row typed in by hand never changed the totals of such an account, so they still hold.
  if (removed.currency !== current.currency) {
    const typed = removed.average === removed.price && removed.unrealized === 0
    return { ...current, holdings: remaining, ...(typed ? {} : { net: null, unrealized: null }) }
  }
  const isManual = current.source?.broker === 'manual'
  const removedValue = removed.value ?? 0
  const net = (isManual ? totalValue(remaining, current.cash) : undefined)
    ?? (current.currency === 'USD' && current.net !== null ? round6(current.net - removedValue) : current.net)
  const unrealized = isManual
    ? totalUnrealized(remaining)
    : (current.currency === 'USD' && current.unrealized !== null && removed.unrealized !== null
        ? round6(current.unrealized - removed.unrealized)
        : totalUnrealized(remaining))

  return {
    ...current,
    holdings: remaining,
    net,
    unrealized
  }
}
