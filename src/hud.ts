import { canvas, quote } from './display.ts'
import type { Candle } from './market.ts'
import type { Portfolio } from './statement.ts'

type Context = CanvasRenderingContext2D

// Each menu panel occupies exactly the two left image tiles. The right side
// belongs to the native list, so swipes need no canvas work or image uploads.
export function surface(width = 576) {
  const ctx = canvas(width, 288).getContext('2d')!
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, width, 288)
  ctx.textBaseline = 'middle'
  return ctx
}

export function text(ctx: Context, value: string, x: number, y: number, width: number,
  size: number, color = '#fff', align: CanvasTextAlign = 'left', bold = true) {
  ctx.fillStyle = color
  ctx.font = (bold ? 'bold ' : '') + size + 'px Arial, sans-serif'
  ctx.textAlign = align
  ctx.fillText(value, x, y, width)
}

export function rule(ctx: Context, y: number, left = 12, right = ctx.canvas.width - 12) {
  ctx.fillStyle = '#555'
  ctx.fillRect(left, y, right - left, 1)
}

export function heading(ctx: Context, title: string, detail: string) {
  text(ctx, title, 12, 23, 290, 26)
  text(ctx, detail, 564, 23, 255, 20, '#ccc', 'right')
  rule(ctx, 44)
}

export function rowInk(ctx: Context, top: number, selected: boolean) {
  if (!selected) return '#fff'
  ctx.fillStyle = 'white'
  ctx.beginPath()
  ctx.roundRect(6, top, 564, 53, 9)
  ctx.fill()
  return '#000'
}

export function trace(ctx: Context, prices: number[], x: number, y: number, width: number, height: number, ink: string) {
  if (prices.length < 2) return
  const low = Math.min(...prices)
  const range = Math.max(...prices) - low
  ctx.strokeStyle = ink
  ctx.lineWidth = 3
  ctx.lineJoin = 'round'
  ctx.beginPath()
  prices.forEach((price, i) => {
    const offset = range ? (price - low) / range : .5
    ctx.lineTo(x + i * width / (prices.length - 1), y + height * (1 - offset))
  })
  ctx.stroke()
}

function panel(title: string) {
  const ctx = surface(288)
  ctx.fillStyle = '#666'
  ctx.fillRect(286, 16, 1, 256)
  ctx.strokeStyle = 'white'
  ctx.lineWidth = 4
  ctx.lineCap = 'round'
  ctx.beginPath()
  for (let i = 0; i < 3; i++) {
    ctx.moveTo(14 + i * 8, 34)
    ctx.lineTo(22 + i * 8, 18)
  }
  ctx.stroke()
  text(ctx, title.toUpperCase(), 51, 27, 221, 20, '#ddd')
  return ctx
}

function amount(value: number, signed = false) {
  return value.toLocaleString('en-US', {
    maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2,
    signDisplay: signed ? 'exceptZero' : 'auto'
  })
}

export function portfolioPanel(data?: Portfolio) {
  if (!data) {
    const ctx = panel('Sightline')
    text(ctx, 'Portfolio', 12, 86, 258, 40)
    rule(ctx, 125)
    text(ctx, 'Import an IBKR', 12, 162, 258, 24)
    text(ctx, 'statement on iPhone', 12, 193, 258, 24)
    text(ctx, 'to see your holdings.', 12, 224, 258, 24)
    return ctx.canvas
  }
  const ctx = panel('Portfolio  /  ' + data.currency)
  const net = data.net === null ? '—' : (data.currency === 'USD' ? '$' : '') + amount(data.net)
  text(ctx, net, 10, 77, 262, 47)
  rule(ctx, 112)
  const rows: [string, number | null][] = [
    ['Day P&L', data.daily], ['Unrealized', data.unrealized],
    ['Realized', data.realized], ['Cash', data.cash]
  ]
  const available = rows.filter(([, value]) => value !== null)
  if (!available.length) available.push(['Holdings', data.holdings.length])
  available.forEach(([label, value], index) => {
    const y = 137 + index * (available.length > 3 ? 31 : 40)
    text(ctx, label, 12, y, 111, 21, '#ccc', 'left', false)
    text(ctx, amount(value!, label !== 'Cash' && label !== 'Holdings'), 273, y, 143, 24, '#fff', 'right')
  })
  rule(ctx, 249)
  const when = data.period?.split(' - ').at(-1) ?? new Date(data.asOf).toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  })
  text(ctx, 'As of ' + when, 12, 269, 260, 18, '#bbb', 'left', false)
  return ctx.canvas
}

export function holdingsPanel(data: Portfolio, start: number, count: number) {
  const ctx = panel('Holdings')
  const total = data.holdings.length
  text(ctx, total === count ? total + (total === 1 ? ' position' : ' positions')
    : (start + 1) + '–' + (start + count) + ' of ' + total, 12, 73, 262, 34)
  rule(ctx, 105)
  text(ctx, 'Unrealized P&L', 12, 137, 260, 22, '#ccc')
  text(ctx, data.unrealized === null ? '—' : amount(data.unrealized, true) + ' ' + data.currency, 12, 176, 260, 30)
  rule(ctx, 213)
  text(ctx, 'Tap to open chart', 12, 249, 260, 22)
  return ctx.canvas
}

export function chartPanel(title: string, symbol: string, period: string, bars: Candle[], count: number, currency?: string) {
  const ctx = panel(title)
  text(ctx, symbol, 12, 76, 185, 36)
  text(ctx, period, 271, 76, 68, 23, '#ccc', 'right')
  if (!bars.length) return ctx.canvas
  const { price, percent } = quote(bars, currency)
  text(ctx, price, 12, 119, 159, 27)
  text(ctx, percent, 271, 119, 96, 23, '#ddd', 'right')
  trace(ctx, bars.slice(-count).map(bar => bar.close), 15, 157, 250, 66, '#fff')
  text(ctx, Math.min(bars.length, count) + ' bars', 12, 259, 250, 21, '#ccc')
  return ctx.canvas
}

export function simplePanel(title: string, detail: string) {
  const ctx = panel('Sightline')
  text(ctx, title, 12, 116, 260, 36)
  rule(ctx, 151)
  text(ctx, detail, 12, 186, 260, 22, '#ccc')
  return ctx.canvas
}
