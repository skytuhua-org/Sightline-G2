import type { Portfolio } from './statement.ts'
import { UnknownBrokerCsvError, csvColumnHeaders, parseRows } from './brokers/shared.ts'
import { automaticPositions, parseMappedPositionsCsv } from './brokers/positions.ts'
import { parseTransactionCsv } from './brokers/transactions.ts'

export type { ColumnMapping } from './brokers/shared.ts'
export { UnknownBrokerCsvError, csvColumnHeaders, parseMappedPositionsCsv }

export function parseBrokerCsv(text: string): Portfolio {
  const rows = parseRows(text)
  const transactions = parseTransactionCsv(rows)
  if (transactions) return transactions
  const positions = automaticPositions(rows)
  if (positions) return positions
  throw new UnknownBrokerCsvError(csvColumnHeaders(text))
}
