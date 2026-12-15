import {
  createChart, createTextWatermark, CandlestickSeries, HistogramSeries, LineSeries, LineStyle,
  ColorType, type IChartApi, type PriceFormatBuiltIn, type Time
} from 'lightweight-charts'
import { addBasis } from './basis.ts'
import { indicatorData, type Indicator } from './indicators.ts'
import type { Candle } from './market.ts'

export function canvas(width = 576, height = 288) {
  const element = document.createElement('canvas')
  element.width = width
  element.height = height
  return element
}

export function png(source: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    source.toBlob(blob => blob ? resolve(blob) : reject(Error('PNG encoding failed')), 'image/png')
  })
}

function blank() {
  const context = canvas().getContext('2d')!
  context.fillStyle = 'black'
  context.fillRect(0, 0, 576, 288)
  context.fillStyle = 'white'
  context.textBaseline = 'middle'
  return context
}

// Keep the canvas for the phone preview and the original text for G2.
const messages = new WeakMap<HTMLCanvasElement, { title: string, detail: string }>()
export function messageText(frame: HTMLCanvasElement) {
  return messages.get(frame)
}

export function message(title: string, detail: string) {
  const ctx = blank()
  ctx.textAlign = 'center'
  ctx.font = 'bold 30px sans-serif'
  ctx.fillText(title, 288, 122, 538)
  ctx.font = '22px sans-serif'
  ctx.fillStyle = '#bbb'
  ctx.fillText(detail, 288, 165, 538)
  messages.set(ctx.canvas, { title, detail })
  return ctx.canvas
}

export function quote(data: Candle[], currency = 'USD', minutes = 0) {
  const last = data[data.length - 1]
  const priorBar = data[data.length - 2]
  const prior = priorBar?.close
  const contiguous = !!priorBar && minutes < 1440 && Math.abs(last.time - priorBar.time - minutes * 60) <= 1
  const reference = prior && Number.isFinite(prior) && prior > 0 && (minutes >= 1440 || contiguous) ? prior : last.open
  const change = Number((100 * (last.close / reference - 1)).toFixed(2))
  const precision = last.close >= 10 ? 2 : last.close >= 1 ? 4 : 5
  const price = last.close.toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision })
  return {
    price: (currency === 'USD' ? '$' : currency + ' ') + price,
    percent: (change > 0 ? '+' : '') + change.toFixed(2) + '%',
    change, precision
  }
}

export function chartFrame(
  data: Candle[], market: string, period: string, minutes: number, style: string, count: number, currency = 'USD',
  indicator: Indicator = 'none', basis?: number
) {
  const ctx = blank()
  const { price, percent } = quote(data, currency, minutes)
  ctx.font = 'bold 24px sans-serif'
  ctx.fillText(market + '  ' + period, 7, 18, 224)
  ctx.font = 'bold 31px sans-serif'
  ctx.textAlign = 'right'
  ctx.fillText(price, 420, 18, 190)
  ctx.font = 'bold 24px sans-serif'
  ctx.fillText(percent, 566, 18, 138)

  // A real attached container lets Lightweight Charts measure fonts and pixel ratio.
  const container = document.createElement('div')
  container.className = 'offscreen-chart'
  document.body.append(container)
  try {
    const chart = plot(container, data, period, style, true, count, indicator, basis, minutes)
    try {
      ctx.drawImage(chart.takeScreenshot(), 0, 36, 576, 252)
    } finally {
      chart.remove()
    }
  } finally {
    container.remove()
  }
  return ctx.canvas
}

export function plot(
  container: HTMLElement, history: Candle[], period: string, style: string, glasses = false,
  count = history.length, indicator: Indicator = 'none', basis?: number, minutes = 15
) {
  const { precision } = quote(history, 'USD', minutes)
  const visibleSlice = history.slice(-count)
  const seriesBars = glasses ? visibleSlice : history
  const spanSeconds = visibleSlice.length > 1
    ? Number(visibleSlice[visibleSlice.length - 1].time) - Number(visibleSlice[0].time)
    : 0
  const showDates = minutes >= 1440 || spanSeconds > 86400
  const showYearMonth = minutes >= 43200 || spanSeconds > 180 * 86400

  const chart = createChart(container, {
    autoSize: !glasses,
    layout: {
      background: { type: ColorType.Solid, color: glasses ? '#000' : '#ffffff' },
      textColor: glasses ? '#ddd' : '#64748b', fontSize: glasses ? 19 : 12, attributionLogo: false
    },
    grid: { vertLines: { visible: false }, horzLines: { color: glasses ? '#363636' : '#eff1f5' } },
    timeScale: {
      visible: !glasses,
      borderVisible: false,
      minBarSpacing: 0.5,
      timeVisible: !showDates,
      secondsVisible: false,
      lockVisibleTimeRangeOnResize: true,
      tickMarkFormatter: (time: Time) => {
        const iso = new Date(Number(time) * 1000).toISOString()
        if (showYearMonth) return iso.slice(0, 7)
        return showDates ? iso.slice(5, 10) : iso.slice(11, 16)
      }
    },
    rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: .06, bottom: .06 } },
    handleScroll: !glasses,
    handleScale: !glasses
  })
  try {
    const priceFormat = { type: 'price' as const, precision, minMove: 10 ** -precision }
    const dense = visibleSlice.length > 70
    const up = glasses ? '#fff' : '#0b7a4f'
    const down = glasses ? (dense ? '#787878' : '#fff') : '#d12f44'
    const common = { priceFormat, priceLineVisible: true, priceLineColor: '#8491a6', lastValueVisible: false }
    if (style === 'line') {
      const series = chart.addSeries(LineSeries, { ...common, color: up, lineWidth: glasses ? (dense ? 2 : 3) : 2 })
      series.setData(seriesBars.map(bar => ({ time: bar.time, value: bar.close })))
      if (basis !== undefined) addBasis(series, basis, glasses)
    } else {
      const series = chart.addSeries(CandlestickSeries, {
        ...common,
        borderVisible: !dense,
        upColor: glasses ? (dense ? '#fff' : '#000') : up,
        downColor: down,
        borderUpColor: up,
        borderDownColor: down,
        wickUpColor: glasses && dense ? '#dcdcdc' : up,
        wickDownColor: down
      })
      series.setData(seriesBars)
      if (basis !== undefined) addBasis(series, basis, glasses)
    }
    if (indicator !== 'none') {
      addIndicator(chart, history, glasses ? count : history.length, indicator, priceFormat, glasses)
    }
    if (!glasses && history.length > count) {
      chart.timeScale().setVisibleLogicalRange({
        from: history.length - count - 0.5,
        to: history.length - 0.5
      })
    } else {
      chart.timeScale().fitContent()
    }
    return chart
  } catch (error) {
    chart.remove()
    throw error
  }
}

function addIndicator(
  chart: IChartApi, history: Candle[], count: number, indicator: Indicator,
  priceFormat: PriceFormatBuiltIn, glasses: boolean
) {
  const { label, points } = indicatorData(history, indicator, count, priceFormat.precision)
  const color = glasses ? '#ccc' : '#7042bf'
  chart.priceScale('right').applyOptions({ scaleMargins: { top: glasses ? .16 : .12, bottom: .06 } })
  createTextWatermark(chart.panes()[0], {
    horzAlign: 'left', vertAlign: 'top',
    lines: [{ text: label, color, fontSize: glasses ? 20 : 14, fontStyle: 'bold' }]
  })
  if (!points.length) return

  const options = { color, priceLineVisible: false, lastValueVisible: false }
  if (indicator === 'sma') {
    chart.addSeries(LineSeries, {
      ...options, priceFormat, lineWidth: 2, lineStyle: LineStyle.Dashed
    }).setData(points)
  } else if (indicator === 'rsi') {
    const series = chart.addSeries(LineSeries, {
      ...options, lineWidth: 2, priceFormat: { type: 'price', precision: 0, minMove: 1 },
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } })
    }, 1)
    series.setData(points)
    for (const price of [30, 70]) {
      series.createPriceLine({
        price, color: glasses ? '#888' : '#9386ae', lineWidth: 1,
        lineStyle: LineStyle.Dashed, axisLabelVisible: false
      })
    }
  } else if (indicator === 'volume') {
    chart.addSeries(HistogramSeries, {
      ...options, priceFormat: { type: 'volume' }
    }, 1).setData(points)
  }
  if (chart.panes().length > 1) chart.panes()[0].setStretchFactor(3)
}

// A 576×288 snapshot never needs more than these bounds. The pixel cap also
// covers extreme aspect ratios before canvas or glasses bitmap memory is allocated.
const maximumSnapshotDimension = 4096
const maximumSnapshotPixels = 8_000_000

function validateSnapshotDimensions(width: number, height: number) {
  if (!width || !height) throw Error('Empty image')
  if (width > maximumSnapshotDimension || height > maximumSnapshotDimension || width * height > maximumSnapshotPixels) {
    throw Error('Snapshot image dimensions are too large.')
  }
}

// Normalize a dark or light chart to black background with 16 levels of green on G2.
export function snapshotFrame(source: HTMLImageElement, note: string) {
  const width = source.naturalWidth
  const height = source.naturalHeight
  validateSnapshotDimensions(width, height)
  const ctx = blank()
  const areaHeight = note ? 256 : 288
  const scale = Math.min(576 / width, areaHeight / height)
  const w = Math.max(1, Math.min(576, Math.round(width * scale)))
  const h = Math.max(1, Math.min(areaHeight, Math.round(height * scale)))
  const x = Math.floor((576 - w) / 2)
  const y = Math.floor((areaHeight - h) / 2)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, x, y, w, h)
  const image = ctx.getImageData(x, y, w, h)
  const pixels = image.data
  let total = 0
  for (let i = 0; i < pixels.length; i += 4) {
    total += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3
  }
  const invert = total > 128 * w * h
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
    const intensity = invert ? 255 - Math.min(r, g, b) : Math.max(r, g, b)
    const gray = Math.max(0, Math.min(15, Math.round((intensity - 38) / 10))) * 17
    pixels[i] = pixels[i + 1] = pixels[i + 2] = gray
  }
  ctx.putImageData(image, x, y)
  if (note) {
    ctx.font = 'bold 19px sans-serif'
    ctx.fillText(note, 8, 272)
  }
  return ctx.canvas
}

export function preview(target: HTMLCanvasElement, source: HTMLCanvasElement) {
  const ctx = target.getContext('2d')!
  ctx.drawImage(source, 0, 0)
  ctx.globalCompositeOperation = 'multiply'
  ctx.fillStyle = '#80ff90'
  ctx.fillRect(0, 0, 576, 288)
  ctx.globalCompositeOperation = 'source-over'
}

export async function decode(source: Blob | string) {
  const img = new Image()
  const loaded = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(Error('Image decoding failed'))
  })
  img.src = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    // Dimensions are available at load time. Check them before decode() asks the
    // browser for a full-resolution bitmap, then decode only bounded images.
    await loaded
    validateSnapshotDimensions(img.naturalWidth, img.naturalHeight)
    await img.decode()
    return img
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(img.src)
  }
}
