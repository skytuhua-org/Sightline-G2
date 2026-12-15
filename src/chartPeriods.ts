export type PeriodKey = '1D' | '5D' | '1M' | '3M' | '6M' | '1Y' | '5Y'

export interface BarSizeSpec {
  readonly minutes: number
  readonly label: string
  readonly name: string
  readonly tradingView: string
}

export interface PeriodSpec {
  readonly key: PeriodKey
  readonly name: string
  readonly defaultMinutes: number
  readonly barCounts: Readonly<Record<number, number>>
}

export const barSizes: readonly BarSizeSpec[] = [
  { minutes: 1, label: '1m', name: '1 minute', tradingView: '1' },
  { minutes: 5, label: '5m', name: '5 minutes', tradingView: '5' },
  { minutes: 15, label: '15m', name: '15 minutes', tradingView: '15' },
  { minutes: 60, label: '1h', name: '1 hour', tradingView: '60' },
  { minutes: 1440, label: '1D', name: '1 day', tradingView: 'D' },
  { minutes: 10080, label: '1W', name: '1 week', tradingView: 'W' },
  { minutes: 43200, label: '1M', name: '1 month', tradingView: 'M' }
]

export const chartPeriods: readonly PeriodSpec[] = [
  { key: '1D', name: '1 day', defaultMinutes: 5, barCounts: { 1: 390, 5: 78, 15: 26, 60: 8 } },
  { key: '5D', name: '5 days', defaultMinutes: 15, barCounts: { 5: 390, 15: 130, 60: 38, 1440: 5 } },
  { key: '1M', name: '1 month', defaultMinutes: 60, barCounts: { 15: 260, 60: 150, 1440: 22, 10080: 5 } },
  { key: '3M', name: '3 months', defaultMinutes: 1440, barCounts: { 1440: 63, 10080: 13 } },
  { key: '6M', name: '6 months', defaultMinutes: 1440, barCounts: { 1440: 126, 10080: 26, 43200: 6 } },
  { key: '1Y', name: '1 year', defaultMinutes: 1440, barCounts: { 1440: 252, 10080: 52, 43200: 12 } },
  { key: '5Y', name: '5 years', defaultMinutes: 10080, barCounts: { 10080: 260, 43200: 60 } }
]

const defaultPeriodByMinutes: Readonly<Record<number, PeriodKey>> = {
  1: '1D',
  5: '5D',
  15: '5D',
  60: '1M',
  1440: '6M',
  10080: '5Y',
  43200: '5Y'
}

export const minZoomBars = 8

export function findPeriodSpec(key: string): PeriodSpec | undefined {
  return chartPeriods.find(spec => spec.key === key)
}

export function findBarSizeSpec(minutes: number): BarSizeSpec | undefined {
  return barSizes.find(spec => spec.minutes === minutes)
}

export function resolvePeriodChange(nextPeriod: PeriodKey): { period: PeriodKey, minutes: number } {
  const spec = findPeriodSpec(nextPeriod) ?? chartPeriods[0]
  return { period: spec.key, minutes: spec.defaultMinutes }
}

export function resolveBarSizeChange(currentPeriod: PeriodKey, nextMinutes: number): { period: PeriodKey, minutes: number } {
  const current = findPeriodSpec(currentPeriod)
  if (current && nextMinutes in current.barCounts) {
    return { period: currentPeriod, minutes: nextMinutes }
  }
  const fallback = defaultPeriodByMinutes[nextMinutes] ?? '6M'
  return { period: fallback, minutes: nextMinutes }
}

export function visibleBarCount(period: PeriodKey, minutes: number): number {
  const spec = findPeriodSpec(period)
  if (spec && minutes in spec.barCounts) return spec.barCounts[minutes]
  const resolved = resolveBarSizeChange(period, minutes)
  return findPeriodSpec(resolved.period)?.barCounts[minutes] ?? 78
}

export function zoomInBars(currentCount: number): number {
  if (!Number.isFinite(currentCount) || currentCount <= minZoomBars) return minZoomBars
  return Math.max(minZoomBars, Math.round(currentCount / 2))
}

export function zoomOutBars(currentCount: number, maxCount: number): number {
  const cap = Math.max(minZoomBars, maxCount)
  if (!Number.isFinite(currentCount) || currentCount >= cap) return cap
  const doubled = currentCount * 2
  return doubled >= cap * 0.85 ? cap : doubled
}
