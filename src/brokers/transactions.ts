import type { Holding, Portfolio, PortfolioSource } from '../statement.ts'
import {
  canon, trimEnd, nonEmptyCount, firstText, indexFor, firstIndex, findTable, cell, missingNumber,
  numeric, parseDateTime, normalizeSymbol, looksOptionSymbol, plainEquityLike, cashLikeSecurity, currencyValue,
  sourcePortfolio, footerRow, exactHeaderSchema, type Table
} from './shared.ts'

interface Trade {
  time: number
  order: number
  symbol: string
  name: string
  currency: string
  side: 'buy' | 'sell'
  quantity: number
  price: number
}

interface NormalizedTrades {
  trades: Trade[]
  skippedUnsupported: number
}

function makeTrade(input: {
  symbol: string
  name: string
  currency: string
  side: 'buy' | 'sell'
  quantity: number | null
  price: number | null
  time: number | null
  order: number
}): Trade {
  const symbol = normalizeSymbol(input.symbol)
  if (!symbol) throw Error('Executed trade row is missing a symbol.')
  let quantity: number | null = null
  if (input.quantity !== null) {
    if (input.quantity < 0 && input.side === 'buy') {
      throw Error(`Negative quantity on a BUY row for ${symbol} indicates sign corruption; export the activity again.`)
    }
    quantity = input.quantity < 0 ? Math.abs(input.quantity) : input.quantity
  }
  const price = input.price
  if (quantity === null || quantity <= 0) throw Error(`Executed trade for ${symbol} is missing a positive quantity.`)
  if (price === null || price <= 0) throw Error(`Executed trade for ${symbol} is missing a positive price.`)
  if (input.time === null) throw Error(`Executed trade for ${symbol} has an unrecognized trade date/time.`)
  return {
    time: input.time,
    order: input.order,
    symbol,
    name: input.name || symbol,
    currency: input.currency,
    side: input.side,
    quantity,
    price
  }
}

function corporateLike(text: string) {
  text = text.replace(/\benergy transfer\b/gi, '') // A company name, not a transfer.
  return /\b(split|merger|spinoff|spin off|transfer|xfer|assignment|assigned|exercise|exercised|expiration|expired|corporate action|reverse split|symbol change)\b/i.test(text) || /\bSPL\b/.test(text)
}

function hasValue(raw: string) {
  return !!raw.trim() && !missingNumber(raw)
}

function nonzeroNumericEvidence(raw: string, field: string) {
  if (!hasValue(raw)) return false
  const value = numeric(raw, field)
  return value !== null && value !== 0
}

function csvRowNumber(table: Table, order: number) {
  return table.headerIndex + order + 2
}

function emptyTrades(): NormalizedTrades {
  return { trades: [], skippedUnsupported: 0 }
}

function parseRobinhood(table: Table): NormalizedTrades {
  const h = table.headers
  const date = indexFor(h, 'Activity Date')
  const symbolIndex = indexFor(h, 'Instrument')
  const descriptionIndex = indexFor(h, 'Description')
  const actionIndex = indexFor(h, 'Trans Code')
  const quantityIndex = indexFor(h, 'Quantity')
  const priceIndex = indexFor(h, 'Price')
  const result = emptyTrades()
  const optionCodes = new Set(['bto', 'sto', 'btc', 'stc', 'oexp', 'oasgn', 'oexcs'])
  table.rows.forEach((row, order) => {
    if (!nonEmptyCount(row) || footerRow(row)) return
    const code = cell(row, actionIndex).toLowerCase()
    const symbol = cell(row, symbolIndex)
    const description = cell(row, descriptionIndex)
    if (cashLikeSecurity(symbol, description)) return
    if (!code) {
      if (hasValue(cell(row, quantityIndex)) || hasValue(cell(row, priceIndex))) {
        throw Error(`Unsupported Robinhood row ${csvRowNumber(table, order)} with missing Trans Code for ${symbol || 'a security'}; only executed stock Buy/Sell rows are reconstructable.`)
      }
      return
    }
    if (optionCodes.has(code) || looksOptionSymbol(symbol, description)) {
      result.skippedUnsupported++
      return
    }
    if (code === 'buy' || code === 'sell') {
      result.trades.push(makeTrade({
        symbol, name: description.split('\n')[0], currency: 'USD', side: code,
        quantity: numeric(cell(row, quantityIndex), 'Quantity'), price: numeric(cell(row, priceIndex), 'Price'),
        time: parseDateTime(cell(row, date)), order
      }))
      return
    }
    if (corporateLike(code + ' ' + description) && (symbol || hasValue(cell(row, quantityIndex)))) {
      throw Error(`Unsupported corporate action in Robinhood history for ${symbol || 'a security'}. Export a positions CSV instead.`)
    }
    if (symbol && (hasValue(cell(row, quantityIndex)) || hasValue(cell(row, priceIndex)))) {
      throw Error(`Unsupported Robinhood transaction row ${code.toUpperCase()}; only executed stock Buy/Sell rows are reconstructable.`)
    }
  })
  return result
}

function parseWebull(table: Table): NormalizedTrades {
  const h = table.headers
  const indexes = {
    name: indexFor(h, 'Name'), symbol: indexFor(h, 'Symbol'), side: indexFor(h, 'Side'),
    filled: indexFor(h, 'Filled'), average: indexFor(h, 'Avg Price'), time: indexFor(h, 'Filled Time')
  }
  const result = emptyTrades()
  table.rows.forEach((row, order) => {
    if (!nonEmptyCount(row) || footerRow(row)) return
    const quantity = numeric(cell(row, indexes.filled), 'Filled')
    if (quantity === null || quantity === 0) return
    const sideText = cell(row, indexes.side).toLowerCase()
    if (sideText !== 'buy' && sideText !== 'sell') throw Error(`Unsupported Webull order side: ${cell(row, indexes.side)}`)
    const symbol = cell(row, indexes.symbol)
    const name = cell(row, indexes.name)
    if (cashLikeSecurity(symbol, name)) return
    if (looksOptionSymbol(symbol, name)) {
      result.skippedUnsupported++
      return
    }
    result.trades.push(makeTrade({
      symbol, name, currency: 'USD', side: sideText,
      quantity, price: numeric(cell(row, indexes.average), 'Avg Price'),
      time: parseDateTime(cell(row, indexes.time)), order
    }))
  })
  return result
}

function parseTastytrade(table: Table, missingCurrency = 'USD'): NormalizedTrades {
  const h = table.headers
  const date = indexFor(h, 'Date')
  const typeIndex = indexFor(h, 'Type')
  const actionIndex = indexFor(h, 'Action')
  const symbolIndex = indexFor(h, 'Symbol')
  const instrumentIndex = indexFor(h, 'Instrument Type')
  const descriptionIndex = indexFor(h, 'Description')
  const quantityIndex = indexFor(h, 'Quantity')
  const priceIndex = indexFor(h, 'Average Price')
  const currencyIndex = indexFor(h, 'Currency')
  const result = emptyTrades()
  table.rows.forEach((row, order) => {
    if (!nonEmptyCount(row) || footerRow(row)) return
    const type = cell(row, typeIndex).toLowerCase()
    const instrument = cell(row, instrumentIndex)
    const action = cell(row, actionIndex).toUpperCase()
    const symbol = cell(row, symbolIndex)
    const description = cell(row, descriptionIndex)
    if (cashLikeSecurity(symbol, description)) return
    if (type === 'money movement' || !type) return
    if (canon(instrument) !== 'equity') {
      if (symbol || hasValue(cell(row, quantityIndex))) result.skippedUnsupported++
      return
    }
    if (type !== 'trade') {
      if (type === 'receive deliver') throw Error(`Unsupported tastytrade corporate/assignment row for ${symbol || 'a security'}. Export a positions CSV instead.`)
      return
    }
    if (action === 'SELL_TO_OPEN' || action === 'BUY_TO_CLOSE') {
      throw Error(`tastytrade short-sale action ${action} is not supported. Export a positions CSV instead.`)
    }
    const side = action === 'BUY_TO_OPEN' ? 'buy' as const : action === 'SELL_TO_CLOSE' ? 'sell' as const : undefined
    if (!side) throw Error(`Unsupported tastytrade equity action: ${action}`)
    const price = numeric(cell(row, priceIndex), 'Average Price')
    result.trades.push(makeTrade({
      symbol, name: description, currency: currencyValue(cell(row, currencyIndex), missingCurrency), side,
      quantity: numeric(cell(row, quantityIndex), 'Quantity'), price: price === null ? null : Math.abs(price),
      time: parseDateTime(cell(row, date)), order
    }))
  })
  return result
}

const tastytradeHistoricalHeaders = ['Date', 'Type', 'Action', 'Symbol', 'Instrument Type', 'Description', 'Value', 'Quantity', 'Average Price', 'Commissions', 'Fees', 'Multiplier', 'Root Symbol', 'Underlying Symbol', 'Expiration Date', 'Strike Price', 'Call or Put', 'Order #']

function findExactHeaderTable(rows: string[][], expected: string[]): Table | undefined {
  for (let index = 0; index < rows.length; index++) {
    if (!exactHeaderSchema(rows[index], expected)) continue
    const headers = trimEnd(rows[index])
    return { headerIndex: index, headers, rows: rows.slice(index + 1) }
  }
}

function parseFirstrade(table: Table): NormalizedTrades {
  const h = table.headers
  const symbolIndex = indexFor(h, 'Symbol')
  const quantityIndex = indexFor(h, 'Quantity')
  const priceIndex = indexFor(h, 'Price')
  const actionIndex = indexFor(h, 'Action')
  const descriptionIndex = indexFor(h, 'Description')
  const date = indexFor(h, 'TradeDate')
  const recordIndex = indexFor(h, 'RecordType')
  const result = emptyTrades()
  table.rows.forEach((row, order) => {
    if (!nonEmptyCount(row) || footerRow(row)) return
    const recordType = cell(row, recordIndex).toLowerCase()
    const symbol = cell(row, symbolIndex)
    const description = cell(row, descriptionIndex)
    const action = cell(row, actionIndex).toUpperCase()
    if (cashLikeSecurity(symbol, description)) return
    if (recordType !== 'trade') {
      const quantityEvidence = nonzeroNumericEvidence(cell(row, quantityIndex), 'Quantity') || nonzeroNumericEvidence(cell(row, priceIndex), 'Price')
      const transferOrCorporate = corporateLike(`${recordType} ${action} ${description}`)
      const cashOnlyText = !symbol && !quantityEvidence && /\bcash\b/i.test(`${action} ${description}`)
      if (cashOnlyText) return
      if (quantityEvidence || transferOrCorporate) {
        throw Error(`Unsupported Firstrade non-trade row ${csvRowNumber(table, order)} for ${symbol || 'a security'}; transfers and corporate-action-like rows cannot be reconstructed conservatively.`)
      }
      return
    }
    if (/(SHORT SALE|COVER SHORT|SELL SHORT)/i.test(action + ' ' + description)) {
      throw Error('Firstrade short-sale rows are not supported. Export a positions CSV instead.')
    }
    if (looksOptionSymbol(symbol, description) || /^(PUT|CALL)\b/i.test(description.trim())) {
      result.skippedUnsupported++
      return
    }
    if (action === 'BUY' || action === 'SELL') {
      result.trades.push(makeTrade({
        symbol, name: description, currency: 'USD', side: action === 'BUY' ? 'buy' : 'sell',
        quantity: numeric(cell(row, quantityIndex), 'Quantity'), price: numeric(cell(row, priceIndex), 'Price'),
        time: parseDateTime(cell(row, date)), order
      }))
      return
    }
    if (hasValue(cell(row, quantityIndex)) || hasValue(cell(row, priceIndex))) {
      throw Error(`Unsupported Firstrade trade action ${action}; positions cannot be reconstructed conservatively.`)
    }
  })
  return result
}

function findMoomooTable(rows: string[][]) {
  for (let index = 0; index < rows.length; index++) {
    const headers = trimEnd(rows[index])
    const qty = firstIndex(headers, ['Fill Qty', 'Filled Qty', 'Fill Quantity', 'Filled Quantity'])
    const price = firstIndex(headers, ['Fill Price', 'Filled Price'])
    const time = firstIndex(headers, ['Fill Time', 'Filled Time'])
    if (indexFor(headers, 'Side') >= 0 && indexFor(headers, 'Symbol') >= 0 && indexFor(headers, 'Status') >= 0 && qty >= 0 && price >= 0 && time >= 0) {
      return { headerIndex: index, headers, rows: rows.slice(index + 1) }
    }
  }
}

interface MoomooFillForValidation {
  quantity: number
  price: number | null
  continuation: boolean
  rowNumber: number
}

interface MoomooOrderForValidation {
  symbol: string
  summaryQuantity: number | null
  summaryPrice: number | null
  summaryPriceTolerance: number
  fills: MoomooFillForValidation[]
}

function parseMoomooOrderSummary(raw: string) {
  if (missingNumber(raw)) return { quantity: null, price: null, priceTolerance: 0 }
  const match = raw.trim().match(/^([^@]+)@([^@]+)$/)
  if (!match) return { quantity: null, price: null, priceTolerance: 0 }
  const quantity = numeric(match[1], 'Filled Qty')
  const price = numeric(match[2], 'Avg Fill Price')
  if (quantity === null || quantity <= 0 || price === null || price <= 0) {
    return { quantity: null, price: null, priceTolerance: 0 }
  }
  const decimals = match[2].match(/\.(\d+)/)?.[1].length ?? 0
  return { quantity, price, priceTolerance: Math.max(0.5 * 10 ** -decimals, 0.00000001) }
}

function validateMoomooOrderAttribution(table: Table) {
  const h = table.headers
  const sideIndex = indexFor(h, 'Side')
  const symbolIndex = indexFor(h, 'Symbol')
  const quantityIndex = firstIndex(h, ['Fill Qty', 'Filled Qty', 'Fill Quantity', 'Filled Quantity'])
  const priceIndex = firstIndex(h, ['Fill Price', 'Filled Price'])
  const summaryIndex = firstIndex(h, ['Filled@Avg Price', 'Filled @ Avg Price', 'Filled Avg Price'])
  const groups: MoomooOrderForValidation[] = []
  let current: MoomooOrderForValidation | undefined
  let continuations = 0
  let firstContinuationRow = 0

  table.rows.forEach((row, order) => {
    if (!nonEmptyCount(row) || footerRow(row)) return
    const side = cell(row, sideIndex)
    const symbol = cell(row, symbolIndex)
    if (side && symbol) {
      const summary = parseMoomooOrderSummary(cell(row, summaryIndex))
      current = {
        symbol,
        summaryQuantity: summary.quantity,
        summaryPrice: summary.price,
        summaryPriceTolerance: summary.priceTolerance,
        fills: []
      }
      groups.push(current)
    } else if (side || symbol) {
      throw Error('Ambiguous partial Moomoo order row; export the combined fill history unchanged.')
    }
    const quantity = numeric(cell(row, quantityIndex), 'Fill Qty')
    if (quantity === null || quantity === 0) return
    if (!current) throw Error('Moomoo fill row has no preceding order context.')
    const continuation = !(side && symbol)
    const rowNumber = csvRowNumber(table, order)
    if (continuation) {
      continuations++
      if (!firstContinuationRow) firstContinuationRow = rowNumber
    }
    current.fills.push({
      quantity,
      price: numeric(cell(row, priceIndex), 'Fill Price'),
      continuation,
      rowNumber
    })
  })

  const requiresAttributionProof = continuations > 0 && groups.length > 1
  const ambiguous = (group: MoomooOrderForValidation, detail: string): Error => {
    const row = group.fills.find(fill => fill.continuation)?.rowNumber ?? firstContinuationRow ?? table.headerIndex + 2
    return Error(`Moomoo continuation fill row ${row} makes order attribution ambiguous for ${group.symbol}: ${detail}. Export grouped fill history with order totals or use a positions CSV.`)
  }
  const unreconciled = (group: MoomooOrderForValidation, detail: string): Error => {
    const row = group.fills[0]?.rowNumber ?? table.headerIndex + 2
    return Error(`Moomoo fills for ${group.symbol} near CSV row ${row} do not reconcile with the Filled@Avg Price order total: ${detail}.`)
  }
  for (const group of groups) {
    if (!group.fills.length) continue
    if (summaryIndex < 0 || group.summaryQuantity === null || group.summaryPrice === null) {
      if (requiresAttributionProof) throw ambiguous(group, 'the export lacks a usable Filled@Avg Price order total')
      continue
    }
    const quantity = group.fills.reduce((sum, fill) => sum + Math.abs(fill.quantity), 0)
    if (Math.abs(quantity - group.summaryQuantity) > 0.00000001) {
      const detail = `grouped fills total ${quantity} but the order reports ${group.summaryQuantity}`
      throw requiresAttributionProof ? ambiguous(group, detail) : unreconciled(group, detail)
    }
    if (group.fills.some(fill => fill.price === null)) continue
    const weighted = group.fills.reduce((sum, fill) => sum + Math.abs(fill.quantity) * fill.price!, 0) / quantity
    if (Math.abs(weighted - group.summaryPrice) > group.summaryPriceTolerance + 0.000000001) {
      const detail = `grouped fills average ${weighted} but the order reports ${group.summaryPrice}`
      throw requiresAttributionProof ? ambiguous(group, detail) : unreconciled(group, detail)
    }
  }
}

function parseMoomoo(table: Table): NormalizedTrades {
  const h = table.headers
  const sideIndex = indexFor(h, 'Side')
  const symbolIndex = indexFor(h, 'Symbol')
  const nameIndex = indexFor(h, 'Name')
  const currencyIndex = indexFor(h, 'Currency')
  const quantityIndex = firstIndex(h, ['Fill Qty', 'Filled Qty', 'Fill Quantity', 'Filled Quantity'])
  const priceIndex = firstIndex(h, ['Fill Price', 'Filled Price'])
  const timeIndex = firstIndex(h, ['Fill Time', 'Filled Time'])
  validateMoomooOrderAttribution(table)
  const result = emptyTrades()
  let context = { side: '', symbol: '', name: '', currency: '' }
  table.rows.forEach((row, order) => {
    if (!nonEmptyCount(row) || footerRow(row)) return
    const side = cell(row, sideIndex)
    const symbol = cell(row, symbolIndex)
    if (side && symbol) {
      context = {
        side, symbol,
        name: cell(row, nameIndex),
        currency: cell(row, currencyIndex)
      }
    } else if (side || symbol) {
      throw Error('Ambiguous partial Moomoo order row; export the combined fill history unchanged.')
    }
    const quantity = numeric(cell(row, quantityIndex), 'Fill Qty')
    if (quantity === null || quantity === 0) return
    if (!context.symbol) throw Error('Moomoo fill row has no preceding order context.')
    if (cashLikeSecurity(context.symbol, context.name)) return
    if (looksOptionSymbol(context.symbol, context.name)) {
      result.skippedUnsupported++
      return
    }
    const sideText = context.side.toLowerCase()
    if (sideText !== 'buy' && sideText !== 'sell') throw Error(`Unsupported Moomoo order side: ${context.side}`)
    result.trades.push(makeTrade({
      symbol: context.symbol, name: context.name, currency: currencyValue(cell(row, currencyIndex), context.currency), side: sideText,
      quantity, price: numeric(cell(row, priceIndex), 'Fill Price'),
      time: parseDateTime(cell(row, timeIndex)), order
    }))
  })
  return result
}

function rejectMultipleAccounts(rows: string[][], accountIndex: number) {
  if (accountIndex < 0) return
  const accounts = new Set<string>()
  for (const row of rows) {
    if (!nonEmptyCount(row) || footerRow(row)) continue
    const account = cell(row, accountIndex)
    if (account) accounts.add(account)
  }
  if (accounts.size > 1) throw Error('Export one account at a time; multiple accounts are not mixed.')
}

function parseQuestrade(table: Table): NormalizedTrades {
  const h = table.headers
  const date = indexFor(h, 'Transaction Date')
  const actionIndex = indexFor(h, 'Action')
  const symbolIndex = indexFor(h, 'Symbol')
  const descriptionIndex = indexFor(h, 'Description')
  const quantityIndex = indexFor(h, 'Quantity')
  const priceIndex = indexFor(h, 'Price')
  const currencyIndex = indexFor(h, 'Currency')
  const accountIndex = indexFor(h, 'Account #')
  rejectMultipleAccounts(table.rows, accountIndex)
  const result = emptyTrades()
  table.rows.forEach((row, order) => {
    if (!nonEmptyCount(row) || footerRow(row)) return
    const action = cell(row, actionIndex)
    const symbol = cell(row, symbolIndex)
    const description = cell(row, descriptionIndex)
    if (cashLikeSecurity(symbol, description)) return
    if (looksOptionSymbol(symbol, description)) {
      result.skippedUnsupported++
      return
    }
    const lower = action.toLowerCase()
    if (lower === 'buy' || lower === 'sell') {
      result.trades.push(makeTrade({
        symbol, name: description, currency: currencyValue(cell(row, currencyIndex), ''), side: lower,
        quantity: numeric(cell(row, quantityIndex), 'Quantity'), price: numeric(cell(row, priceIndex), 'Price'),
        time: parseDateTime(cell(row, date)), order
      }))
      return
    }
    const evidence = nonzeroNumericEvidence(cell(row, quantityIndex), 'Quantity') || nonzeroNumericEvidence(cell(row, priceIndex), 'Price')
    if (corporateLike(action + ' ' + description) || evidence) {
      if (symbol || evidence) throw Error(`Unsupported Questrade activity ${action}; positions cannot be reconstructed conservatively.`)
    }
  })
  return result
}

function findFidelityTransactionTable(rows: string[][]) {
  return findTable(rows, ['Run Date', 'Action', 'Symbol', 'Description', 'Type', 'Quantity', 'Price'])
}

function parseFidelityTransactions(table: Table): NormalizedTrades {
  const h = table.headers
  const date = indexFor(h, 'Run Date')
  const actionIndex = indexFor(h, 'Action')
  const symbolIndex = indexFor(h, 'Symbol')
  const descriptionIndex = indexFor(h, 'Description')
  const quantityIndex = indexFor(h, 'Quantity')
  const priceIndex = firstIndex(h, ['Price ($)', 'Price'])
  const accountIndex = firstIndex(h, ['Account Number', 'Account'])
  rejectMultipleAccounts(table.rows, accountIndex)
  const result = emptyTrades()
  table.rows.forEach((row, order) => {
    if (!nonEmptyCount(row) || footerRow(row)) return
    const action = cell(row, actionIndex).toUpperCase().replace(/\s+/g, ' ')
    const symbol = cell(row, symbolIndex)
    const description = cell(row, descriptionIndex)
    if (/(SHORT SALE|SHORT COVER|SELL SHORT)/.test(action)) {
      throw Error('Fidelity short-sale rows are not supported. Export a positions CSV instead.')
    }
    if (cashLikeSecurity(symbol, description)) return
    if (looksOptionSymbol(symbol, description) || (/^(ASSIGNED|EXPIRED|EXERCISED)\b/.test(action) && !symbol)) {
      result.skippedUnsupported++
      return
    }
    const buy = action.startsWith('YOU BOUGHT') || action.startsWith('REINVESTMENT')
    const sell = action.startsWith('YOU SOLD')
    if (buy || sell) {
      result.trades.push(makeTrade({
        symbol, name: description, currency: 'USD', side: buy ? 'buy' : 'sell',
        quantity: numeric(cell(row, quantityIndex), 'Quantity'), price: numeric(cell(row, priceIndex), 'Price ($)'),
        time: parseDateTime(cell(row, date)), order
      }))
      return
    }
    if (corporateLike(action) && (symbol || hasValue(cell(row, quantityIndex)))) {
      throw Error(`Unsupported Fidelity corporate action ${action}; export a positions CSV instead.`)
    }
    if (symbol && (hasValue(cell(row, quantityIndex)) || hasValue(cell(row, priceIndex)))) {
      throw Error(`Unsupported Fidelity action ${action}; only executed stock buys/sells are reconstructable.`)
    }
  })
  return result
}

function parseSchwabTransactions(table: Table): NormalizedTrades {
  if (table.rows.some(row => /^transactions for account\b/i.test(firstText(row)))) {
    throw Error('Export one account at a time; multiple accounts are not mixed.')
  }
  const h = table.headers
  const date = indexFor(h, 'Date')
  const actionIndex = indexFor(h, 'Action')
  const symbolIndex = indexFor(h, 'Symbol')
  const descriptionIndex = indexFor(h, 'Description')
  const quantityIndex = indexFor(h, 'Quantity')
  const priceIndex = indexFor(h, 'Price')
  const result = emptyTrades()
  table.rows.forEach((row, order) => {
    if (!nonEmptyCount(row) || footerRow(row) || canon(firstText(row)) === 'transactions total') return
    const action = cell(row, actionIndex)
    const symbol = cell(row, symbolIndex)
    const description = cell(row, descriptionIndex)
    if (/(SHORT SALE|SHORT COVER|SELL SHORT)/i.test(action + ' ' + description)) {
      throw Error('Schwab short-sale rows are not supported. Export a positions CSV instead.')
    }
    if (cashLikeSecurity(symbol, description)) return
    if (looksOptionSymbol(symbol, description)) {
      result.skippedUnsupported++
      return
    }
    const lower = action.toLowerCase()
    const buy = lower === 'buy' || lower === 'reinvest shares'
    const sell = lower === 'sell'
    if (buy || sell) {
      result.trades.push(makeTrade({
        symbol, name: description, currency: 'USD', side: buy ? 'buy' : 'sell',
        quantity: numeric(cell(row, quantityIndex), 'Quantity'), price: numeric(cell(row, priceIndex), 'Price'),
        time: parseDateTime(cell(row, date)), order
      }))
      return
    }
    if (corporateLike(action + ' ' + description) && (symbol || hasValue(cell(row, quantityIndex)))) {
      throw Error(`Unsupported Schwab corporate action ${action}; export a positions CSV instead.`)
    }
    if (symbol && (hasValue(cell(row, quantityIndex)) || hasValue(cell(row, priceIndex)))) {
      throw Error(`Unsupported Schwab action ${action}; only executed stock buys/sells are reconstructable.`)
    }
  })
  return result
}

function tidy(value: number) {
  return Number(value.toPrecision(12))
}

function reconstruct(broker: string, normalized: NormalizedTrades): Portfolio {
  const label = `${broker} trade history estimate${normalized.skippedUnsupported ? ' (unsupported rows skipped)' : ''}`
  const source: PortfolioSource = { broker, label, kind: 'transactions', estimated: true }
  const portfolio = sourcePortfolio(source, '')
  const states = new Map<string, { symbol: string, name: string, currency: string, quantity: number, cost: number }>()
  const momentSides = new Map<string, Set<'buy' | 'sell'>>()
  for (const trade of normalized.trades) {
    const momentKey = `${trade.currency}\0${trade.symbol}\0${trade.time}`
    const sides = momentSides.get(momentKey) ?? new Set<'buy' | 'sell'>()
    sides.add(trade.side)
    momentSides.set(momentKey, sides)
    if (sides.size > 1) throw Error(`${broker} has mixed buys and sells for ${trade.symbol} at the same execution timestamp; export intraday times or use a positions CSV because execution order is ambiguous.`)
  }
  const trades = [...normalized.trades].sort((a, b) => a.time - b.time || a.order - b.order)
  for (const trade of trades) {
    const key = `${trade.currency}\0${trade.symbol}`
    let state = states.get(key)
    if (!state) {
      state = { symbol: trade.symbol, name: trade.name, currency: trade.currency, quantity: 0, cost: 0 }
      states.set(key, state)
    }
    if (trade.name) state.name = trade.name
    if (trade.side === 'buy') {
      state.quantity += trade.quantity
      state.cost += trade.quantity * trade.price
      continue
    }
    if (trade.quantity - state.quantity > 0.00000001) {
      throw Error(`${broker} sell of ${trade.symbol} exceeds reconstructed shares; export complete history or use a positions CSV. Short sales are unsupported.`)
    }
    const remaining = Math.max(0, state.quantity - trade.quantity)
    state.cost = state.quantity ? state.cost * (remaining / state.quantity) : 0
    state.quantity = remaining
  }
  for (const state of states.values()) {
    if (state.quantity <= 0.00000001) continue
    const quantity = tidy(state.quantity)
    const holding: Holding = {
      symbol: state.symbol,
      name: state.name || state.symbol,
      currency: state.currency,
      quantity,
      price: null,
      value: null,
      average: tidy(state.cost / quantity),
      unrealized: null,
      realized: null,
      assetClass: 'STK'
    }
    if (state.currency === 'USD' && plainEquityLike(state.symbol)) holding.usListing = true
    portfolio.holdings.push(holding)
  }
  if (!normalized.trades.length) throw Error(`${broker} file contains no reconstructable executed stock buys or sells.`)
  portfolio.holdings.sort((a, b) => a.symbol.localeCompare(b.symbol) || a.currency.localeCompare(b.currency))
  const currencies = [...new Set(portfolio.holdings.map(row => row.currency))]
  portfolio.currency = currencies.length === 1 ? currencies[0] : ''
  return portfolio
}


export function parseTransactionCsv(rows: string[][]): Portfolio | undefined {
  const strictAdapters: { required: string[], parse: (table: Table) => NormalizedTrades, broker: string }[] = [
    {
      broker: 'Robinhood',
      required: ['Activity Date', 'Process Date', 'Settle Date', 'Instrument', 'Description', 'Trans Code', 'Quantity', 'Price', 'Amount'],
      parse: parseRobinhood
    },
    {
      broker: 'Webull',
      required: ['Name', 'Symbol', 'Side', 'Status', 'Filled', 'Total Qty', 'Price', 'Avg Price', 'Placed Time', 'Filled Time'],
      parse: parseWebull
    },
    {
      broker: 'tastytrade',
      required: ['Date', 'Type', 'Sub Type', 'Action', 'Symbol', 'Instrument Type', 'Description', 'Value', 'Quantity', 'Average Price', 'Commissions', 'Fees', 'Multiplier', 'Root Symbol', 'Underlying Symbol', 'Expiration Date', 'Strike Price', 'Call or Put', 'Order #', 'Currency'],
      parse: parseTastytrade
    },
    {
      broker: 'Firstrade',
      required: ['Symbol', 'Quantity', 'Price', 'Action', 'Description', 'TradeDate', 'SettledDate', 'Interest', 'Amount', 'Commission', 'Fee', 'CUSIP', 'RecordType'],
      parse: parseFirstrade
    },
    {
      broker: 'Questrade',
      required: ['Transaction Date', 'Settlement Date', 'Action', 'Symbol', 'Description', 'Quantity', 'Price', 'Gross Amount', 'Commission', 'Net Amount', 'Currency', 'Account #', 'Activity Type', 'Account Type'],
      parse: parseQuestrade
    },
    {
      broker: 'Schwab',
      required: ['Date', 'Action', 'Symbol', 'Description', 'Quantity', 'Price', 'Fees & Comm', 'Amount'],
      parse: parseSchwabTransactions
    }
  ]
  for (const adapter of strictAdapters) {
    const table = findTable(rows, adapter.required)
    if (table) return reconstruct(adapter.broker, adapter.parse(table))
  }
  const tastytradeHistorical = findExactHeaderTable(rows, tastytradeHistoricalHeaders)
  if (tastytradeHistorical) return reconstruct('tastytrade', parseTastytrade(tastytradeHistorical, ''))
  const fidelityTransactions = findFidelityTransactionTable(rows)
  if (fidelityTransactions) return reconstruct('Fidelity', parseFidelityTransactions(fidelityTransactions))
  const moomoo = findMoomooTable(rows)
  if (moomoo) return reconstruct('Moomoo', parseMoomoo(moomoo))
}
