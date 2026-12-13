import { LineStyle, type AutoscaleInfo, type ISeriesApi } from 'lightweight-charts'
import stocks from '../ibkr-symbols.json' with { type: 'json' }
import type { Provider } from './market.ts'
import { hasUSChart, type Holding } from './statement.ts'

type PriceSeries = ISeriesApi<'Line'> | ISeriesApi<'Candlestick'>

function validPrice(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0
}

export function holdingBasis(holding: Holding | undefined, provider: Provider, currency?: string) {
  if (!holding?.currency || provider === 'kraken' || !validPrice(holding.average)) return
  if (!Number.isFinite(holding.quantity) || holding.quantity === 0) return
  if (currency !== undefined && currency !== holding.currency) return

  // IBKR contracts trade in their own currency. Symbol-only feeds quote US listings in USD.
  if (provider === 'ibkr' && holding.contractId) return holding.average
  if (provider === 'ibkr' && !stocks.includes(holding.symbol)) return
  if (hasUSChart(holding)) return holding.average
}

export function addBasis(series: PriceSeries, basis: number, glasses: boolean) {
  if (!validPrice(basis)) return
  series.applyOptions({
    autoscaleInfoProvider(original: () => AutoscaleInfo | null) {
      const info = original()
      if (!info?.priceRange) return info
      const { minValue, maxValue } = info.priceRange
      // Keep at least 80% of the price span for the bars. Farther lines clip at their true price.
      const allowance = (maxValue - minValue) / 4
      if (basis < minValue - allowance || basis > maxValue + allowance) return info
      return {
        ...info,
        priceRange: { minValue: Math.min(minValue, basis), maxValue: Math.max(maxValue, basis) }
      }
    }
  })
  series.createPriceLine({
    price: basis, title: 'Avg', axisLabelVisible: true,
    color: glasses ? '#fff' : '#7338ad',
    lineStyle: LineStyle.LargeDashed, lineWidth: 2
  })
}
