import { canvas, message } from './display.ts'
import { stockHistory } from './market.ts'
import { chartSymbol, hasUSChart, type Holding, type Portfolio } from './statement.ts'

const limit = 10

interface Mover {
  holding: Holding
  price: number
  close: number
  date: string
  percent: number
}

export interface Movers {
  since: string
  rows: Mover[]
  note: string
}

// IBKR exports either a single calendar date or a range. Compare days in UTC.
function periodEnd(period: string) {
  const end = period.trim().split(/\s+[-–—]\s+/).at(-1)!
  const english = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(end)
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(end)
  if (!english && !iso) return ''
  const date = new Date(english ? end + ' GMT' : end)
  if (!Number.isFinite(date.getTime())) return ''
  const day = date.toISOString().slice(0, 10)
  if (english ? date.getUTCDate() !== Number(english[2]) : day !== end) return ''
  return day
}

export async function loadMovers(portfolio: Portfolio, signal: AbortSignal): Promise<Movers> {
  signal.throwIfAborted()
  const since = periodEnd(portfolio.period ?? '')
  const rows: Mover[] = []
  if (!since) return { since, rows, note: 'Import a statement with a valid end date.' }

  const eligible = new Map<string, { holding: Holding, price: number }>()
  for (const holding of portfolio.holdings) {
    const { price } = holding
    if (!hasUSChart(holding) || !price || price <= 0 || !Number.isFinite(price)) continue
    const symbol = chartSymbol(holding.symbol)
    if (!eligible.has(symbol)) eligible.set(symbol, { holding, price })
  }
  if (!eligible.size) return { since, rows, note: 'No US stocks with a statement price.' }

  const queue = [...eligible].slice(0, limit)
  async function worker() {
    while (queue.length) {
      signal.throwIfAborted()
      const [symbol, { holding, price }] = queue.shift()!
      try {
        const { bars } = await stockHistory(symbol, 1440, signal)
        const { close, time } = bars.at(-1)!
        const date = new Date(time * 1000).toISOString().slice(0, 10)
        if (date <= since || time * 1000 > Date.now()) continue
        const percent = (close - price) / price * 100
        if (Number.isFinite(percent)) rows.push({ holding, price, close, date, percent })
      } catch {
        // Keep other symbols when the feed lacks history for a listing.
        signal.throwIfAborted()
      }
    }
  }
  await Promise.all([worker(), worker()])
  signal.throwIfAborted()
  rows.sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent) || a.holding.symbol.localeCompare(b.holding.symbol))
  const checked = Math.min(eligible.size, limit)
  const notes = []
  if (!rows.length) notes.push('No newer closes available. Try again later.')
  else if (rows.length < checked) notes.push(`${checked - rows.length} without a newer close.`)
  if (eligible.size > limit) notes.push(`Checked the first ${limit} of ${eligible.size} eligible stocks.`)
  return { since, rows, note: notes.join(' ') }
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 5 })
const change = new Intl.NumberFormat('en-US', { signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function renderMovers(container: HTMLElement, movers: Movers, onSelect: (index: number) => void) {
  const info = document.createElement('p')
  info.textContent = movers.rows.length
    ? `Price change since ${movers.since} · Fintable IEX daily closes may be delayed. ${movers.note}`
    : movers.note
  container.replaceChildren(info)
  movers.rows.forEach((row, index) => {
    const item = document.createElement('div')
    item.className = 'position'
    const details = document.createElement('div')
    const title = document.createElement('strong')
    title.textContent = row.holding.symbol + '  ' + change.format(row.percent) + '%'
    title.className = row.percent > 0 ? 'gain' : row.percent < 0 ? 'loss' : ''
    const prices = document.createElement('span')
    prices.textContent = `${dollars.format(row.price)} → ${dollars.format(row.close)} · ${row.date}`
    details.append(title, prices)
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Chart'
    button.setAttribute('aria-label', 'Chart for ' + row.holding.symbol)
    button.onclick = () => onSelect(index)
    item.append(details, button)
    container.append(item)
  })
}

export function moversFrame({ since, rows, note }: Movers, index = 0) {
  if (!rows.length) return message('Movers', note)
  const ctx = canvas().getContext('2d')!
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 576, 288)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 23px sans-serif'
  ctx.fillText('Movers since ' + since, 10, 27)
  ctx.textAlign = 'right'
  ctx.fillText('IEX · may lag', 566, 27)
  const start = Math.floor(index / 4) * 4
  rows.slice(start, start + 4).forEach((row, offset) => {
    const y = 38 + offset * 53
    const selected = start + offset === index
    if (selected) {
      ctx.fillStyle = 'white'
      ctx.fillRect(1, y, 574, 51)
    }
    ctx.fillStyle = selected ? 'black' : 'white'
    ctx.textAlign = 'left'
    ctx.font = 'bold 25px sans-serif'
    ctx.fillText(row.holding.symbol, 10, y + 34, 171)
    ctx.textAlign = 'right'
    ctx.fillText(change.format(row.percent) + '%', 566, y + 34, 165)
    ctx.fillText(dollars.format(row.close), 388, y + 23, 192)
    ctx.font = '19px sans-serif'
    ctx.fillText(row.date, 388, y + 44)
  })
  ctx.fillStyle = 'white'
  ctx.font = '20px sans-serif'
  ctx.textAlign = 'left'
  ctx.fillText(`${index + 1} / ${rows.length}` + (note ? ' · Partial results' : ''), 10, 277)
  ctx.textAlign = 'right'
  ctx.fillText('Tap for chart', 566, 277)
  return ctx.canvas
}
