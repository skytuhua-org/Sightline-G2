import Papa from 'papaparse'
import type { Portfolio, PortfolioSource } from '../statement.ts'

export interface ColumnMapping {
  symbol: string
  quantity: string
  price?: string
  value?: string
  average?: string
  name?: string
  currency?: string
}

export class UnknownBrokerCsvError extends Error {
  headers: string[]

  constructor(headers: string[]) {
    super('Unrecognized broker CSV format. Map the columns manually or export a supported positions/activity CSV.')
    this.name = 'UnknownBrokerCsvError'
    this.headers = headers
  }
}

export interface Table {
  headerIndex: number
  headers: string[]
  rows: string[][]
}

export function canon(value: string) {
  return value.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
}

export function trimEnd(row: string[]) {
  const result = [...row]
  while (result.length && result[result.length - 1] === '') result.pop()
  return result
}

export function exactHeaderSchema(row: string[], expected: string[]) {
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')
  const headers = trimEnd(row)
  return headers.length === expected.length && headers.every((header, index) => normalize(header) === normalize(expected[index]))
}

export function nonEmptyCount(row: string[]) {
  return row.filter(cell => cell.trim()).length
}

export function firstText(row: string[]) {
  return row.find(cell => cell.trim())?.trim() ?? ''
}

export function parseRows(text: string) {
  if (typeof text !== 'string' || !text.trim()) throw Error('The CSV file is empty.')
  const parsed = Papa.parse<string[]>(text, { delimiter: ',', skipEmptyLines: false })
  if (parsed.errors.length) throw Error(`Check the CSV format and export again. ${parsed.errors[0].message}`)
  const rows = parsed.data.map(row => row.map(value => String(value ?? '').trim()))
  while (rows.length && !nonEmptyCount(rows[0])) rows.shift()
  while (rows.length && !nonEmptyCount(rows[rows.length - 1])) rows.pop()
  if (!rows.length) throw Error('The CSV file is empty.')
  return rows
}

function looksLikeHeader(row: string[]) {
  if (nonEmptyCount(row) < 2) return false
  const hints = new Set(['symbol', 'ticker', 'date', 'activity date', 'run date', 'transaction date', 'side'])
  return row.some(cell => hints.has(canon(cell)))
}

export function csvColumnHeaders(text: string): string[] {
  const rows = parseRows(text)
  for (const row of rows) {
    if (looksLikeHeader(row)) return trimEnd(row)
  }
  const fallback = rows.find(row => nonEmptyCount(row) >= 2) ?? rows[0]
  return trimEnd(fallback)
}

const canonNames = new Map<string, string>()

// Every broker format tries every row of the file as its header, so compare first letters before the slow clean-up.
export function indexFor(headers: string[], name: string) {
  let wanted = canonNames.get(name)
  if (wanted === undefined) canonNames.set(name, wanted = canon(name))
  return headers.findIndex(header => {
    const first = header.search(/[a-z0-9]/i)
    return header.charAt(first).toLowerCase() === wanted.charAt(0) && canon(header) === wanted
  })
}

export function firstIndex(headers: string[], names: string[]) {
  for (const name of names) {
    const index = indexFor(headers, name)
    if (index >= 0) return index
  }
  return -1
}

export function findTable(rows: string[][], required: string[]): Table | undefined {
  for (let index = 0; index < rows.length; index++) {
    const headers = trimEnd(rows[index])
    if (nonEmptyCount(headers) < 2) continue
    if (required.every(name => indexFor(headers, name) >= 0)) {
      return { headerIndex: index, headers, rows: rows.slice(index + 1) }
    }
  }
}

export function cell(row: string[], index: number) {
  return index >= 0 ? (row[index] ?? '').trim() : ''
}

const missingNumbers = new Set(['', '-', '--', '—', '–', 'n/a', 'na', 'incomplete', 'null', 'none'])

export function missingNumber(raw: string) {
  return missingNumbers.has(raw.trim().toLowerCase())
}

export function numeric(raw: string, field: string): number | null {
  const original = raw
  let text = raw.trim()
  if (missingNumber(text)) return null
  let sign = 1
  const parenthesized = text.match(/^\((.*)\)$/)
  if (parenthesized) {
    sign = -1
    text = parenthesized[1].trim()
  }
  if (parenthesized && /^[+-]|^[$@]\s*[+-]/.test(text)) {
    throw Error(`Invalid numeric value in ${field}: ${original}`)
  }
  let prefix = false
  if (text.startsWith('$') || text.startsWith('@')) {
    prefix = true
    text = text.slice(1).trim()
  }
  if (text.startsWith('+') || text.startsWith('-')) {
    if (text.startsWith('-')) sign *= -1
    text = text.slice(1).trim()
    if (!prefix && (text.startsWith('$') || text.startsWith('@'))) text = text.slice(1).trim()
  }
  if (!/^(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)$/.test(text)) {
    throw Error(`Invalid numeric value in ${field}: ${original}`)
  }
  const value = sign * Number(text.replaceAll(',', ''))
  if (!Number.isFinite(value)) throw Error(`Invalid numeric value in ${field}: ${original}`)
  return value
}

export function parseDateTime(raw: string) {
  let text = raw.trim().replace(/\s+as of\s+.*$/i, '').trim()
  let meridian = ''
  const captureMeridian = () => {
    const found = text.match(/\s+([AP])\.?M\.?$/i)
    if (!found) return false
    meridian = found[1].toUpperCase()
    text = text.slice(0, found.index).trim()
    return true
  }
  if (!captureMeridian()) {
    text = text.replace(/\s+[A-Z]{2,5}$/, '')
    captureMeridian()
  }
  const hourValue = (value: string | undefined) => {
    let hour = Number(value ?? 0)
    if (!meridian) return hour
    if (hour < 1 || hour > 12) return Number.NaN
    if (meridian === 'P' && hour !== 12) hour += 12
    if (meridian === 'A' && hour === 12) hour = 0
    return hour
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    // Safari rejects an offset without a colon, such as -0500.
    const timestamp = Date.parse(text.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
    if (Number.isFinite(timestamp)) return timestamp
  }
  let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/)
  if (match) return validTime(Number(match[1]), Number(match[2]), Number(match[3]), hourValue(match[4]), Number(match[5] ?? 0), Number(match[6] ?? 0))
  match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
  if (match) {
    let year = Number(match[3])
    if (year < 100) year += 2000
    return validTime(year, Number(match[1]), Number(match[2]), hourValue(match[4]), Number(match[5] ?? 0), Number(match[6] ?? 0))
  }
  match = text.match(/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
  if (match) {
    const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(match[1].slice(0, 3).toLowerCase()) + 1
    if (month) return validTime(Number(match[3]), month, Number(match[2]), hourValue(match[4]), Number(match[5] ?? 0), Number(match[6] ?? 0))
  }
  return null
}

export function validTime(year: number, month: number, day: number, hour: number, minute: number, second: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null
  const time = Date.UTC(year, month - 1, day, hour, minute, second)
  const check = new Date(time)
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? time : null
}

export function normalizeSymbol(raw: string) {
  const symbol = raw.trim().toUpperCase().replace(/\s+/g, ' ')
  if (/^BRK[./\- ]A$/.test(symbol)) return 'BRK A'
  if (/^BRK[./\- ]B$/.test(symbol)) return 'BRK B'
  return symbol
}

export function looksOptionSymbol(symbol: string, description = '') {
  const compact = symbol.replace(/[\s-]+/g, '').toUpperCase()
  if (/^-/.test(symbol.trim())) return true
  if (/^[A-Z]+\d{6}[CP]\d{8}$/.test(compact)) return true
  const marketPrefixed = compact.match(/^[A-Z]{2}\.\.?[A-Z][A-Z0-9]{0,11}(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[CP]\d{1,8}$/)
  if (marketPrefixed && validTime(2000 + Number(marketPrefixed[1]), Number(marketPrefixed[2]), Number(marketPrefixed[3]), 0, 0, 0) !== null) return true
  if (/^[A-Z]+\d{1,2}(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\d{2}[CP]\d/.test(compact)) return true
  if (/\d/.test(symbol) && /(?:\s|_)(CALL|PUT|[CP])(?:\.\d+)?$/i.test(symbol.trim())) return true
  // "Nasdaq 100 Covered Call ETF" is a fund, not an option.
  return /\b(CALL|PUT)\b/.test(description.toUpperCase().replace(/\bCOVERED CALLS?\b/g, '')) && /\d/.test(description)
}

export function cashLikeSecurity(symbol: string, description = '', securityType = '') {
  const compact = symbol.trim().toUpperCase().replace(/\*+$/, '')
  if (/^(SPAXX|FDRXX|FZFXX|FCASH|SWVXX|SNVXX|VMFXX)$/.test(compact)) return true
  const type = canon(securityType)
  if (type === 'cash' || type.includes('money market') || type === 'cash cash investments') return true
  return /\b(money market|cash sweep|bank sweep|held in cash)\b/i.test(description) && !/\bETF\b/i.test(description)
}

export function plainEquityLike(symbol: string) {
  if (looksOptionSymbol(symbol)) return false
  if (/^[A-Z]{4}X$/.test(symbol)) return false // US mutual funds
  return /^[A-Z][A-Z0-9.]{0,11}(?: [AB])?$/.test(symbol)
}

export function equityTypeStatus(raw: string) {
  if (!raw.trim()) return undefined
  const type = canon(raw)
  if (/equity|stock|etf|exchange traded/.test(type)) return true
  return false
}

export function currencyValue(raw: string, fallback: string, field = 'currency') {
  const value = raw.trim().toUpperCase()
  if (!value) return fallback
  if (!/^[A-Z]{3}$/.test(value)) throw Error(`Invalid ${field}: ${raw}`)
  return value
}

export function sourcePortfolio(source: PortfolioSource, currency: string): Portfolio {
  return {
    source, currency, period: '', holdings: [],
    net: null, daily: null, unrealized: null, realized: null, cash: null,
    buyingPower: null, available: null, excess: null, margin: null
  }
}

export function footerRow(row: string[]) {
  const first = firstText(row)
  if (!first) return false
  const text = canon(first)
  if (first.startsWith('*') || first.startsWith('©') || /^copyright/i.test(first)) return true
  if (/^(the data and information|date downloaded|generated at|brokerage services|transactions total|for informational purposes)/.test(text)) return true
  if (nonEmptyCount(row) === 1 && /^end of (report|file|statement|data)\b/.test(text)) return true
  return nonEmptyCount(row) === 1 && text.length > 35
}
