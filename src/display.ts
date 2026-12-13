import { createChart, CandlestickSeries, AreaSeries, ColorType, type Time } from 'lightweight-charts'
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

export function chartFrame(data: Candle[], market: string, period: string, style: string, source: string, currency = 'USD') {
  const ctx = blank()
  const last = data[data.length - 1]
  const change = Number((100 * (last.close / last.open - 1)).toFixed(2))
  const precision = last.close >= 10 ? 2 : last.close >= 1 ? 4 : 5
  const price = last.close.toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision })
  ctx.font = 'bold 25px sans-serif'
  ctx.fillText(market + '  ' + period, 7, 24, 184)
  ctx.font = 'bold 31px sans-serif'
  ctx.textAlign = 'right'
  ctx.fillText((currency === 'USD' ? '$' : currency + ' ') + price, 415, 24, 214)
  ctx.font = 'bold 24px sans-serif'
  ctx.fillText((change > 0 ? '+' : '') + change.toFixed(2) + '%', 566, 24, 138)

  // A real attached container lets Lightweight Charts measure fonts and pixel ratio.
  const container = document.createElement('div')
  container.style.cssText = 'position:fixed;left:-2000px;top:0;width:576px;height:210px'
  document.body.append(container)
  const chart = createChart(container, {
    width: 576, height: 210,
    layout: { background: { type: ColorType.Solid, color: '#000' }, textColor: '#ddd', fontSize: 20, attributionLogo: false },
    grid: { vertLines: { visible: false }, horzLines: { color: '#364038' } },
    timeScale: {
      visible: true, borderVisible: false, timeVisible: period !== '1D', secondsVisible: false,
      tickMarkFormatter: (time: Time) => {
        const iso = new Date(Number(time) * 1000).toISOString()
        return period === '1D' || period === '4h' ? iso.slice(5, 10) : iso.slice(11, 16)
      }
    },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: .12, bottom: .12 } },
    handleScroll: false, handleScale: false
  })
  try {
    const priceFormat = { type: 'price' as const, precision, minMove: 10 ** -precision }
    const common = { priceFormat, priceLineVisible: true, priceLineColor: '#888', lastValueVisible: false }
    if (style === 'line') {
      const series = chart.addSeries(AreaSeries, {
        ...common, lineColor: '#fff', lineWidth: 3, topColor: '#666', bottomColor: '#080808'
      })
      series.setData(data.map(bar => ({ time: bar.time, value: bar.close })))
    } else {
      const series = chart.addSeries(CandlestickSeries, {
        ...common, upColor: '#000', downColor: '#fff',
        borderUpColor: '#fff', borderDownColor: '#fff', wickUpColor: '#fff', wickDownColor: '#fff'
      })
      series.setData(data)
    }
    chart.timeScale().fitContent()
    ctx.drawImage(chart.takeScreenshot(), 0, 46, 576, 210)
  } finally {
    chart.remove()
    container.remove()
  }
  ctx.fillStyle = '#ccc'
  ctx.font = '20px sans-serif'
  ctx.textAlign = 'left'
  const legend = source + '  /  ' + data.length + ' bars'
  ctx.fillText(ctx.measureText(legend).width > 308 ? source : legend, 8, 273, 308)
  ctx.textAlign = 'right'
  const barTime = new Date(last.time * 1000).toISOString().slice(0, 16).replace('T', ' ')
  ctx.fillText(barTime + ' UTC', 567, 273, 235)
  return ctx.canvas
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
