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

export function message(title: string, detail: string) {
  const ctx = blank()
  ctx.textAlign = 'center'
  ctx.font = 'bold 30px sans-serif'
  ctx.fillText(title, 288, 122, 538)
  ctx.font = '22px sans-serif'
  ctx.fillStyle = '#bbb'
  ctx.fillText(detail, 288, 165, 538)
  return ctx.canvas
}

export function quote(data: Candle[], currency = 'USD') {
  const last = data[data.length - 1]
  const change = Number((100 * (last.close / last.open - 1)).toFixed(2))
  const precision = last.close >= 10 ? 2 : last.close >= 1 ? 4 : 5
  const price = last.close.toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision })
  return {
    price: (currency === 'USD' ? '$' : currency + ' ') + price,
    percent: (change > 0 ? '+' : '') + change.toFixed(2) + '%',
    change, precision
  }
}

export function chartFrame(
  data: Candle[], market: string, period: string, style: string, count: number, currency = 'USD',
  indicator: Indicator = 'none', basis?: number
) {
  const ctx = blank()
  const { price, percent } = quote(data, currency)
  ctx.font = 'bold 26px Arial, sans-serif'
  ctx.fillText(market, 9, 19, 136)
  const left = Math.min(136, Math.ceil(ctx.measureText(market).width)) + 21
  ctx.fillStyle = 'white'
  ctx.beginPath()
  ctx.roundRect(left, 5, 56, 26, 5)
  ctx.fill()
  ctx.fillStyle = 'black'
  ctx.textAlign = 'center'
  ctx.font = 'bold 20px Arial, sans-serif'
  ctx.fillText(period, left + 28, 19, 50)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 31px Arial, sans-serif'
  ctx.textAlign = 'right'
  ctx.fillText(price, 428, 19, 410 - left - 56)
  ctx.font = 'bold 24px Arial, sans-serif'
  ctx.fillText(percent, 566, 19, 124)

  // A real attached container lets Lightweight Charts measure fonts and pixel ratio.
  const container = document.createElement('div')
  container.style.cssText = 'position:fixed;left:-2000px;top:0;width:576px;height:252px'
  document.body.append(container)
  try {
    const chart = plot(container, data, period, style, true, count, indicator, basis)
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
  count = history.length, indicator: Indicator = 'none', basis?: number
) {
  const { precision } = quote(history)
  const data = history.slice(-count)
  const chart = createChart(container, {
    autoSize: !glasses,
    layout: {
      background: { type: ColorType.Solid, color: glasses ? '#000' : '#ffffff' },
      textColor: glasses ? '#ddd' : '#64748b', fontSize: glasses ? 19 : 12, attributionLogo: false
    },
    grid: { vertLines: { visible: false }, horzLines: {
      color: glasses ? '#444' : '#eff1f5', style: glasses ? LineStyle.Dotted : LineStyle.Solid
    } },
    timeScale: {
      visible: !glasses, borderVisible: false, timeVisible: period !== '1D', secondsVisible: false,
      lockVisibleTimeRangeOnResize: true,
      tickMarkFormatter: (time: Time) => {
        const iso = new Date(Number(time) * 1000).toISOString()
        return period === '1D' || period === '4h' ? iso.slice(5, 10) : iso.slice(11, 16)
      }
    },
    rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: glasses ? .09 : .06, bottom: glasses ? .09 : .06 } },
    handleScroll: false, handleScale: false
  })
  try {
    const priceFormat = { type: 'price' as const, precision, minMove: 10 ** -precision }
    const up = glasses ? '#fff' : '#0d8a5a'
    const down = glasses ? '#fff' : '#d12f44'
    const common = { priceFormat, priceLineVisible: true, priceLineColor: glasses ? '#bbb' : '#8491a6', lastValueVisible: false }
    if (style === 'line') {
      const series = chart.addSeries(LineSeries, { ...common, color: up, lineWidth: glasses ? 3 : 2 })
      series.setData(data.map(bar => ({ time: bar.time, value: bar.close })))
      if (basis !== undefined) addBasis(series, basis, glasses)
    } else {
      const series = chart.addSeries(CandlestickSeries, {
        ...common, upColor: glasses ? '#000' : up, downColor: down,
        borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down
      })
      series.setData(data)
      if (basis !== undefined) addBasis(series, basis, glasses)
    }
    if (indicator !== 'none') addIndicator(chart, history, count, indicator, priceFormat, glasses)
    chart.timeScale().fitContent()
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

// Normalize a dark or light chart to black background with 16 levels of green on G2.
export function mirrorFrame(source: HTMLImageElement | HTMLVideoElement, note?: string, focus = 'full') {
  const ctx = blank()
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight
  if (!width || !height) throw Error('Empty image')
  const areaHeight = note ? 256 : 288
  const zoom = focus === 'full' ? 1 : 2
  const scale = Math.min(576 / width, areaHeight / height) * zoom
  const w = Math.max(1, Math.min(576, Math.round(width * scale)))
  const h = Math.max(1, Math.min(areaHeight, Math.round(height * scale)))
  const cropWidth = Math.min(width, w / scale)
  const cropHeight = Math.min(height, h / scale)
  const left = (width - cropWidth) * (focus === 'right' || focus === 'bottom' ? 1 : .5)
  const top = (height - cropHeight) * (focus === 'bottom' ? 1 : .5)
  const x = Math.floor((576 - w) / 2)
  const y = Math.floor((areaHeight - h) / 2)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, left, top, cropWidth, cropHeight, x, y, w, h)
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
  img.src = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    await img.decode()
    return img
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(img.src)
  }
}
