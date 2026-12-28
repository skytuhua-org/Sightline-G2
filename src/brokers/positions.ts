import type { Holding, Portfolio, PortfolioSource } from '../statement.ts'
import {
  canon, trimEnd, nonEmptyCount, firstText, parseRows, indexFor, firstIndex, cell, missingNumber, numeric,
  normalizeSymbol, looksOptionSymbol, plainEquityLike, equityTypeStatus, cashLikeSecurity, currencyValue,
  sourcePortfolio, footerRow, exactHeaderSchema, type ColumnMapping, type Table
} from './shared.ts'

interface PositionColumns {
  symbol: number
  quantity: number
  price: number
  value: number
  average: number
  costBasisTotal: number
  unrealized: number
  name: number
  currency: number
  accountNumber: number
  accountName: number
  securityType: number
}

interface PositionSpec {
  broker: string
  label: string
  usDollarContext?: boolean
}

function pick(headers: string[], synonyms: string[], monetary = false) {
  for (const synonym of synonyms) {
    const wanted = canon(synonym)
    for (let index = 0; index < headers.length; index++) {
      if (canon(headers[index]) !== wanted) continue
      if (monetary && headers[index].includes('%')) continue
      return index
    }
  }
  return -1
}

const symbolColumns = ['Symbol', 'Ticker', 'Security Symbol', 'Symbol/CUSIP', 'Stock Symbol']
const quantityColumns = ['Quantity', 'Qty', 'Shares', 'Qty (Quantity)', 'Shares Held', 'Units', 'Position Quantity', 'Number of Shares']
const priceColumns = ['Last Price', 'Price', 'Current Price', 'Share Price', 'Market Price', 'Mkt Price', 'Latest Price', 'Mark Price', 'Close Price', 'Last']
const valueColumns = ['Current Value', 'Market Value', 'Mkt Value', 'Mkt Val', 'Mkt Val (Market Value)', 'Total Value', 'Position Value', 'Value $', 'Mark Value', 'Value']
const averageColumns = ['Cost Basis Per Share', 'Average Cost Basis', 'Average Cost', 'Avg Cost', 'Cost Per Share', 'Price Paid', 'Cost Price', 'Diluted Cost', 'Unit Cost', 'Purchase Price']
const costTotalColumns = ['Cost Basis Total', 'Total Cost Basis', 'Total Cost']
const unrealizedColumns = ['Unrealized P/L', 'Unrealized Gain/Loss', 'Total Gain/Loss Dollar', 'Gain/Loss Dollar', 'Gain/Loss $', 'Gain $ (Gain/Loss $)', 'Total Gain $', 'Unrealized', 'P/L']
const nameColumns = ['Description', 'Name', 'Security Description', 'Security Name', 'Investment Name', 'Asset Description']
const currencyColumns = ['Currency', 'Curr', 'CCY']
const accountNumberColumns = ['Account Number', 'Account #', 'Account No', 'Acct Number', 'Account']
const accountNameColumns = ['Account Name', 'Account Nickname', 'Account Title']
const securityTypeColumns = ['Security Type', 'Security Type(s)', 'Asset Type', 'Instrument Type']

function transactionLike(headers: string[]) {
  const set = new Set(headers.map(canon))
  return ['trans code', 'side', 'status', 'action', 'activity date', 'process date', 'settle date', 'trade date', 'tradedate', 'transaction date', 'run date', 'recordtype', 'filled', 'total qty', 'avg price', 'filled time', 'fill time'].some(name => set.has(name))
}

function positionsCodeSymbolIndex(headers: string[]) {
  const codeMatches = headers.flatMap((header, index) => canon(header) === 'code' ? [index] : [])
  if (codeMatches.length !== 1) return -1
  const code = codeMatches[0]
  const canonical = new Set(headers.map(canon))
  const transactionEvidence = ['date', 'time', 'date time', 'order date', 'order time', 'transaction type', 'order type', 'order status', 'order id', 'order'].some(name => canonical.has(name))
  if (code < 0 || transactionLike(headers) || transactionEvidence || pick(headers, quantityColumns) < 0) return -1
  const moomooEvidence = ['Mkt Price', 'Mkt Value', 'Diluted Cost', 'P/L'].some(name => {
    const index = indexFor(headers, name)
    return index >= 0 && !headers[index].includes('%')
  })
  if (!moomooEvidence) return -1
  const financial = new Set([
    pick(headers, priceColumns, true),
    pick(headers, valueColumns, true),
    pick(headers, averageColumns, true),
    pick(headers, costTotalColumns, true),
    pick(headers, unrealizedColumns, true)
  ].filter(index => index >= 0))
  return financial.size >= 2 ? code : -1
}

const quantityNames = new Set(quantityColumns.map(canon))

function positionsColumns(headers: string[], guardTransactions = true): PositionColumns | undefined {
  // Every row of a large file is tried as a header, so rule out ordinary rows before the full match.
  if (!headers.some(header => quantityNames.has(canon(header)))) return
  const standardSymbol = pick(headers, symbolColumns)
  const columns: PositionColumns = {
    symbol: standardSymbol >= 0 ? standardSymbol : positionsCodeSymbolIndex(headers),
    quantity: pick(headers, quantityColumns),
    price: pick(headers, priceColumns, true),
    value: pick(headers, valueColumns, true),
    average: pick(headers, averageColumns, true),
    costBasisTotal: pick(headers, costTotalColumns, true),
    unrealized: pick(headers, unrealizedColumns, true),
    name: pick(headers, nameColumns),
    currency: pick(headers, currencyColumns),
    accountNumber: pick(headers, accountNumberColumns),
    accountName: pick(headers, accountNameColumns),
    securityType: pick(headers, securityTypeColumns)
  }
  if (columns.symbol < 0 || columns.quantity < 0) return
  if (guardTransactions && transactionLike(headers)) return
  return columns
}

function skippablePositionRow(row: string[], symbol: string, description: string, securityType = '') {
  const values = row.map(canon).filter(Boolean)
  if (values.some(value => value.includes('pending activity'))) return true
  if (cashLikeSecurity(symbol, description, securityType)) return true
  if (values.some(value => ['account total', 'positions total', 'position total', 'portfolio total', 'transactions total'].includes(value))) return true
  if (canon(symbol) === 'total' || canon(firstText(row)) === 'total') return true
  const cashSymbol = canon(symbol)
  const cashDescription = canon(description)
  // USD and CASH are also real tickers, told apart by their company name.
  if (/^(cash|usd|us dollar|cash cash investments)$/.test(cashSymbol) &&
      (!cashDescription || /\b(cash|dollars?|currency)\b/.test(cashDescription))) return true
  if (/^(cash|cash cash investments)$/.test(cashDescription)) return true
  return /\*+$/.test(symbol.trim()) && /^(SPAXX|FDRXX|FCASH)/i.test(symbol.trim().replace(/\*+$/, ''))
}

function repeatedHeader(row: string[], columns: PositionColumns, headers: string[]) {
  return canon(cell(row, columns.symbol)) === canon(headers[columns.symbol]) &&
    canon(cell(row, columns.quantity)) === canon(headers[columns.quantity])
}

function exactHeaderRepeat(row: string[], headers: string[]) {
  const repeated = trimEnd(row)
  const original = trimEnd(headers)
  return repeated.length === original.length && repeated.every((value, index) => value === original[index])
}

const vanguardPositionsHeader = ['Account Number', 'Investment Name', 'Symbol', 'Shares', 'Share Price', 'Total Value']
const vanguardTransactionHeaders = [
  ['Account Number', 'Trade Date', 'Settlement Date', 'Transaction Type', 'Transaction Description', 'Investment Name', 'Symbol', 'Shares', 'Share Price', 'Principal Amount', 'Commission Fees', 'Net Amount', 'Accrued Interest', 'Account Type'],
  ['Account Number', 'Trade Date', 'Settlement Date', 'Transaction Type', 'Transaction Description', 'Investment Name', 'Symbol', 'Shares', 'Share Price', 'Principal Amount', 'Commissions and Fees', 'Net Amount', 'Accrued Interest', 'Account Type'],
  ['Account Number', 'Trade Date', 'Process Date', 'Transaction Type', 'Transaction Description', 'Investment Name', 'Share Price', 'Shares', 'Gross Amount', 'Net Amount']
]

function canonicalVanguardPositionsHeader(headers: string[]) {
  return exactHeaderSchema(headers, vanguardPositionsHeader)
}

function canonicalVanguardTransactionHeader(row: string[]) {
  return vanguardTransactionHeaders.some(header => exactHeaderSchema(row, header))
}

function automaticPositionRows(rows: string[][], candidate: { index: number, headers: string[] }) {
  const following = rows.slice(candidate.index + 1)
  if (!canonicalVanguardPositionsHeader(candidate.headers)) return following
  const transactionIndex = following.findIndex(row => canonicalVanguardTransactionHeader(row))
  return transactionIndex >= 0 ? following.slice(0, transactionIndex) : following
}

function vanguardTotalRow(table: Table, row: string[], columns: PositionColumns) {
  if (!canonicalVanguardPositionsHeader(table.headers)) return false
  if (canon(cell(row, columns.name)) !== 'total') return false
  if (cell(row, columns.symbol)) return false
  if (!missingNumber(cell(row, columns.quantity)) || !missingNumber(cell(row, columns.price))) return false
  try {
    return numeric(cell(row, columns.value), table.headers[columns.value] ?? 'total value') !== null
  } catch {
    return false
  }
}

function accountOnPositionRow(row: string[], columns: PositionColumns) {
  return cell(row, columns.accountNumber) || cell(row, columns.accountName)
}

function accountContinuity(rows: string[][], columns: PositionColumns, headers: string[]) {
  let account = ''
  let missing = false
  let conflict = false
  for (const original of rows) {
    const row = trimEnd(original)
    if (!nonEmptyCount(row) || footerRow(row) || repeatedHeader(row, columns, headers)) continue
    const rawSymbol = cell(row, columns.symbol)
    const description = cell(row, columns.name)
    const securityType = cell(row, columns.securityType)
    if (skippablePositionRow(row, rawSymbol, description, securityType) || nonEmptyCount(row) === 1) continue
    const value = accountOnPositionRow(row, columns)
    if (!value) {
      missing = true
      continue
    }
    if (!account) account = value
    else if (account !== value) conflict = true
  }
  return { account, missing, conflict }
}

function rowsWithoutProvenRepeatedHeaders(table: Table, columns: PositionColumns) {
  const repeatedIndexes = table.rows.flatMap((row, index) => repeatedHeader(trimEnd(row), columns, table.headers) ? [index] : [])
  if (!repeatedIndexes.length) return table.rows
  const first = repeatedIndexes[0]
  const rowNumber = table.headerIndex + first + 2
  const continuity = accountContinuity(table.rows, columns, table.headers)
  if (continuity.conflict) {
    throw Error(`Repeated positions header at CSV row ${rowNumber} is followed by conflicting account values; export one account at a time.`)
  }
  const exactRepeats = repeatedIndexes.every(index => exactHeaderRepeat(table.rows[index], table.headers))
  if (exactRepeats && continuity.account && !continuity.missing) {
    const skipped = new Set(repeatedIndexes)
    return table.rows.filter((_, index) => !skipped.has(index))
  }
  throw Error(`Repeated positions header at CSV row ${rowNumber} is ambiguous: it may be pagination or multiple positions sections, and single-account continuity cannot be proven. Export one positions table at a time.`)
}

function exactFinancialDuplicateKey(holding: Holding) {
  return [holding.quantity, holding.price, holding.value, holding.average, holding.unrealized]
    .map(value => value === null ? 'null' : String(value))
    .join('\u001f')
}

function mergeDuplicateHoldings(holdings: Holding[]) {
  const groups = new Map<string, Holding[]>()
  for (const holding of holdings) {
    const key = `${holding.currency}\0${holding.symbol}`
    const group = groups.get(key) ?? []
    group.push(holding)
    groups.set(key, group)
  }
  const merged: Holding[] = []
  let consolidated = false
  for (const group of groups.values()) {
    if (group.length === 1) {
      merged.push(group[0])
      continue
    }
    consolidated = true
    const exactRows = new Set<string>()
    for (const row of group) {
      const exactKey = exactFinancialDuplicateKey(row)
      if (exactRows.has(exactKey)) {
        throw Error(`Exact duplicate rows for ${row.symbol} are indistinguishable from a duplicated positions section; remove the duplication or export an aggregated positions CSV.`)
      }
      exactRows.add(exactKey)
    }
    const first = group[0]
    const quantity = group.reduce((sum, row) => sum + row.quantity, 0)
    const price = group.every(row => row.price !== null)
      ? group.reduce((sum, row) => sum + row.price! * row.quantity, 0) / quantity
      : null
    const value = group.every(row => row.value !== null)
      ? group.reduce((sum, row) => sum + row.value!, 0)
      : null
    const average = group.every(row => row.average !== null)
      ? group.reduce((sum, row) => sum + row.average! * row.quantity, 0) / quantity
      : null
    const unrealized = group.every(row => row.unrealized !== null)
      ? group.reduce((sum, row) => sum + row.unrealized!, 0)
      : null
    const holding: Holding = {
      symbol: first.symbol,
      name: first.name,
      currency: first.currency,
      quantity,
      price,
      value,
      average,
      unrealized,
      realized: null,
      assetClass: group.every(row => row.assetClass === 'STK') ? 'STK' : 'OTHER'
    }
    if (group.every(row => row.usListing)) holding.usListing = true
    merged.push(holding)
  }
  return { holdings: merged, consolidated }
}

function parsePositions(table: Table, columns: PositionColumns, spec: PositionSpec): Portfolio {
  const source: PortfolioSource = { broker: spec.broker, label: spec.label, kind: 'positions', estimated: false }
  const holdings: Holding[] = []
  const accounts = new Set<string>()
  let skippedUnsupported = 0
  const inputRows = rowsWithoutProvenRepeatedHeaders(table, columns)
  const kinds = table.headers.flatMap((header, index) =>
    /^(type|side|action|trans code|transaction ?type)$/.test(canon(header)) ? [index] : [])
  if (inputRows.some(row => kinds.some(index => /^(buy|bought|sell|sold|short)\b(?![- ]term)/i.test(cell(row, index))))) {
    throw Error('This looks like a trade history or has short positions. Export a positions CSV instead.')
  }
  for (const original of inputRows) {
    const row = trimEnd(original)
    if (!nonEmptyCount(row)) continue
    if (footerRow(row)) continue
    const rawSymbol = cell(row, columns.symbol)
    const description = cell(row, columns.name)
    const rowSecurityType = cell(row, columns.securityType)
    if (vanguardTotalRow(table, row, columns)) continue
    if (skippablePositionRow(row, rawSymbol, description, rowSecurityType)) continue
    if (nonEmptyCount(row) === 1) {
      const only = firstText(row)
      if (!rawSymbol) throw Error('Position row is missing a symbol.')
      if (/^[A-Z0-9. -]{1,12}$/.test(only)) throw Error(`Position row for ${only} is missing quantity.`)
      continue
    }
    const account = cell(row, columns.accountNumber) || cell(row, columns.accountName)
    if (account) {
      accounts.add(account)
      if (accounts.size > 1) throw Error('Export one account at a time; multiple accounts are not mixed.')
    }
    const symbol = normalizeSymbol(rawSymbol)
    if (!symbol) throw Error('Position row is missing a symbol.')
    if (symbol.length > 64 || /[\r\n]/.test(symbol)) throw Error(`Unsupported position symbol: ${symbol}`)
    if (looksOptionSymbol(symbol, description) || canon(rowSecurityType).includes('option')) {
      skippedUnsupported++
      continue
    }
    const quantity = numeric(cell(row, columns.quantity), table.headers[columns.quantity])
    if (quantity === null) throw Error(`Position row for ${symbol} is missing quantity.`)
    if (quantity < 0) throw Error(`Negative or short position in ${symbol} is not supported.`)
    if (quantity === 0) continue
    const price = numeric(cell(row, columns.price), table.headers[columns.price] ?? 'price')
    const value = numeric(cell(row, columns.value), table.headers[columns.value] ?? 'value')
    let average = numeric(cell(row, columns.average), table.headers[columns.average] ?? 'average cost')
    const costBasisTotal = numeric(cell(row, columns.costBasisTotal), table.headers[columns.costBasisTotal] ?? 'cost basis')
    const unrealized = numeric(cell(row, columns.unrealized), table.headers[columns.unrealized] ?? 'gain/loss')
    if (average === null && costBasisTotal !== null) average = costBasisTotal / quantity
    if (price !== null && price < 0) throw Error(`Negative price for ${symbol} is not supported.`)
    if (value !== null && value < 0) throw Error(`Negative market value for ${symbol} is not supported.`)
    if (average !== null && average < 0) throw Error(`Negative cost basis for ${symbol} is not supported.`)
    const currency = currencyValue(cell(row, columns.currency), spec.usDollarContext ? 'USD' : '')
    const securityType = cell(row, columns.securityType)
    const equityType = equityTypeStatus(securityType)
    const option = looksOptionSymbol(symbol, description)
    const holding: Holding = {
      symbol,
      name: description || symbol,
      currency,
      quantity,
      price,
      value,
      average,
      unrealized,
      realized: null,
      assetClass: equityType === false || option ? 'OTHER' : 'STK'
    }
    if (currency === 'USD' && equityType !== false && !option && plainEquityLike(symbol)) holding.usListing = true
    holdings.push(holding)
  }
  if (skippedUnsupported) source.label += ' (unsupported rows skipped)'
  const deduplicated = mergeDuplicateHoldings(holdings)
  if (deduplicated.consolidated) source.label += ' (duplicate symbol rows consolidated)'
  const currencies = [...new Set(deduplicated.holdings.map(row => row.currency))]
  const currency = currencies.length === 1 ? currencies[0] : ''
  const portfolio = sourcePortfolio(source, currency)
  portfolio.holdings = deduplicated.holdings
  return portfolio
}

function exactColumn(headers: string[], supplied: string | undefined, field: string, required: boolean) {
  const wanted = supplied?.trim() ?? ''
  if (!wanted) {
    if (required) throw Error(`Map the ${field} column.`)
    return -1
  }
  const matches = headers.flatMap((header, index) => header === wanted ? [index] : [])
  if (!matches.length) throw Error(`The ${field} column "${wanted}" is not present in the CSV.`)
  if (matches.length > 1) throw Error(`The ${field} column "${wanted}" is ambiguous because it appears more than once.`)
  return matches[0]
}

export function parseMappedPositionsCsv(text: string, mapping: ColumnMapping): Portfolio {
  if (!mapping?.symbol?.trim()) throw Error('Map the symbol column.')
  if (!mapping.quantity?.trim()) throw Error('Map the quantity column.')
  const rows = parseRows(text)
  const required = [mapping.symbol.trim(), mapping.quantity.trim()]
  const headerCandidates = rows.flatMap((row, index) => required.every(name => trimEnd(row).includes(name)) ? [index] : [])
  const headerIndex = headerCandidates[0] ?? 0
  const headers = trimEnd(rows[headerIndex])
  const nonExactRepeat = headerCandidates.slice(1).find(index => !exactHeaderRepeat(rows[index], headers))
  if (nonExactRepeat !== undefined) {
    throw Error(`Positions header-like row at CSV row ${nonExactRepeat + 1} does not exactly repeat the mapped header; multiple positions sections are not supported.`)
  }
  const columns: PositionColumns = {
    symbol: exactColumn(headers, mapping.symbol, 'symbol', true),
    quantity: exactColumn(headers, mapping.quantity, 'quantity', true),
    price: exactColumn(headers, mapping.price, 'price', false),
    value: exactColumn(headers, mapping.value, 'value', false),
    average: exactColumn(headers, mapping.average, 'average', false),
    costBasisTotal: -1,
    unrealized: -1,
    name: exactColumn(headers, mapping.name, 'name', false),
    currency: exactColumn(headers, mapping.currency, 'currency', false),
    accountNumber: pick(headers, accountNumberColumns),
    accountName: pick(headers, accountNameColumns),
    securityType: -1
  }
  return parsePositions({ headerIndex, headers, rows: rows.slice(headerIndex + 1) }, columns, { broker: 'manual', label: 'Manually mapped positions' })
}

function schwabPositionsTable(rows: string[][]) {
  const titles = rows.flatMap((row, index) => /^positions for account\b/i.test(firstText(row)) ? [index] : [])
  if (titles.length > 1) throw Error('Export one account at a time; multiple accounts are not mixed.')
  if (!titles.length) return undefined
  for (let index = titles[0] + 1; index < rows.length; index++) {
    const headers = trimEnd(rows[index])
    if (positionsColumns(headers)) return { table: { headerIndex: index, headers, rows: rows.slice(index + 1) }, columns: positionsColumns(headers)! }
  }
}

function hasHeader(headers: string[], name: string) {
  return indexFor(headers, name) >= 0
}

function fidelityLike(headers: string[]) {
  const account = firstIndex(headers, [...accountNumberColumns, ...accountNameColumns]) >= 0
  const identity = firstIndex(headers, symbolColumns) >= 0 && firstIndex(headers, nameColumns) >= 0 && firstIndex(headers, quantityColumns) >= 0
  const fidelityValues = ['Last Price', 'Current Value', 'Cost Basis Total', 'Cost Basis Per Share', 'Average Cost Basis'].some(name => hasHeader(headers, name))
  return account && identity && fidelityValues
}

export function automaticPositions(rows: string[][]) {
  const schwab = schwabPositionsTable(rows)
  if (schwab) return parsePositions(schwab.table, schwab.columns, { broker: 'schwab', label: 'Schwab positions', usDollarContext: true })
  const candidates: { index: number, headers: string[], columns: PositionColumns }[] = []
  for (let index = 0; index < rows.length; index++) {
    const headers = trimEnd(rows[index])
    const columns = positionsColumns(headers)
    if (columns) candidates.push({ index, headers, columns })
  }
  if (candidates.length > 1) {
    const first = candidates[0]
    const exactRepeats = candidates.every(candidate => exactHeaderRepeat(candidate.headers, first.headers))
    if (!exactRepeats) throw Error('Export one account or positions section at a time; multiple accounts are not mixed.')
  }
  const candidate = candidates[0]
  if (!candidate) return
  const table = { headerIndex: candidate.index, headers: candidate.headers, rows: automaticPositionRows(rows, candidate) }
  if (fidelityLike(candidate.headers)) return parsePositions(table, candidate.columns, { broker: 'fidelity', label: 'Fidelity positions', usDollarContext: true })
  return parsePositions(table, candidate.columns, { broker: 'generic', label: 'Positions CSV' })
}
