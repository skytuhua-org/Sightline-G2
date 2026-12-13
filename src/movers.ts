import { canvas, message } from './display.ts'
import { stockHistory } from './market.ts'
import { chartSymbol, hasUSChart, type Holding, type Portfolio } from './statement.ts'

const limit = 10
const months = ['january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december']

function checkAbort(signal: AbortSignal) {
  if (!signal.aborted) return
  throw signal.reason ?? new DOMException('Aborted', 'AbortError')
}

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
  checked?: number
  more?: boolean
}

// IBKR exports either a single calendar date or a range. Compare days in UTC.
function periodEnd(period: string) {
  const end = period.trim().split(/\s+[-–—]\s+/).at(-1)!
  const english = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(end)
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(end)
  let year: number, month: number, day: number
  if (english) {
    month = months.indexOf(english[1].toLowerCase())
    if (month < 0) return ''
    day = Number(english[2])
    year = Number(english[3])
  } else if (iso) {
    year = Number(iso[1])
    month = Number(iso[2]) - 1
    day = Number(iso[3])
  } else return ''
  const date = new Date(Date.UTC(year, month, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return ''
  return date.toISOString().slice(0, 10)
}

export async function loadMovers(portfolio: Portfolio, signal: AbortSignal, previous?: Movers): Promise<Movers> {
  checkAbort(signal)
  const since = periodEnd(portfolio.period ?? '')
  const rows: Mover[] = previous?.rows.slice() ?? []
  if (!since) return { since, rows, note: 'Import a statement with a valid end date.' }

  const eligible = new Map<string, { holding: Holding, price: number }>()
  for (const holding of portfolio.holdings) {
    const { price } = holding
    if (!hasUSChart(holding) || !price || price <= 0 || !Number.isFinite(price)) continue
    const symbol = chartSymbol(holding.symbol)
    if (!eligible.has(symbol)) eligible.set(symbol, { holding, price })
  }
  if (!eligible.size) return { since, rows, note: 'No US stocks with a statement price.' }

  const offset = previous?.checked ?? 0
  const queue = [...eligible].slice(offset, offset + limit)
  const batch = queue.length
  let failed = 0
  async function worker() {
    while (queue.length) {
      checkAbort(signal)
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
        checkAbort(signal)
        failed++
      }
    }
  }
  await Promise.all([worker(), worker()])
  checkAbort(signal)
  if (failed === batch && !rows.length) throw Error('Could not reach daily prices. Check your connection and retry.')
  rows.sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent) || a.holding.symbol.localeCompare(b.holding.symbol))
  const checked = Math.min(eligible.size, offset + limit)
  const more = checked < eligible.size
  const notes = []
  if (!rows.length) notes.push(failed ? 'Some prices failed to load and none had a newer close.' : 'No newer closes available. Try again later.')
  else if (rows.length < checked) notes.push(`${checked - rows.length} unavailable or unchanged since statement.`)
  if (more) notes.push(`Checked ${checked} of ${eligible.size} eligible stocks.`)
  return { since, rows, note: notes.join(' '), checked, more }
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 5 })
const change = new Intl.NumberFormat('en-US', { signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function renderMovers(container: HTMLElement, movers: Movers, onSelect: (index: number) => void) {
  const info = document.createElement('p')
  info.textContent = movers.rows.length
    ? `Unadjusted price change since ${movers.since} · may be delayed or affected by splits. ${movers.note}`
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

export function moversFrame({ since, rows, note, more }: Movers, index = 0) {
  if (more && index === rows.length) return message('Check more holdings', 'Tap to include the next group')
  if (!rows.length) return message('Movers', note)
  const ctx = canvas().getContext('2d')!
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 576, 288)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 23px sans-serif'
  ctx.fillText('Movers since ' + since, 10, 27)
  ctx.textAlign = 'right'
  ctx.fillText(more ? 'Swipe for more' : 'Price change', 566, 27)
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

export function moversView(list: HTMLElement, show: (frame: HTMLCanvasElement) => void,
                           open: (holding: Holding) => void) {
  let portfolio: Portfolio | undefined
  let data: Movers | undefined
  let index = 0
  let request: AbortController | undefined

  function select(i: number) {
    if (!data || request) return
    index = i
    if (i === data.rows.length && data.more) void load()
    else if (data.rows[i]) open(data.rows[i].holding)
  }

  function draw() {
    if (!data) return
    renderMovers(list, data, select)
    if (data.more) {
      const more = document.createElement('button')
      more.textContent = 'Check more holdings'
      more.onclick = () => select(data!.rows.length)
      list.append(more)
    }
    show(moversFrame(data, index))
  }

  async function load() {
    if (!portfolio) return
    const controller = new AbortController()
    request = controller
    const timeout = window.setTimeout(() => controller.abort('timeout'), 20000)
    list.textContent = 'Checking daily prices…'
    show(message('Movers', list.textContent))
    try {
      const result = await loadMovers(portfolio, controller.signal, data)
      if (request !== controller) return
      data = result
      index = 0
      draw()
    } catch {
      if (request !== controller) return
      const retry = document.createElement('button')
      retry.textContent = 'Retry daily prices'
      retry.onclick = load
      list.replaceChildren(retry)
      show(message('Prices unavailable', 'Tap to retry'))
      data = undefined
    } finally {
      window.clearTimeout(timeout)
      if (request === controller) request = undefined
    }
  }

  return {
    start(statement: Portfolio) {
      portfolio = statement
      if (data) draw()
      else void load()
    },
    stop(keep: boolean) {
      request?.abort()
      request = undefined
      list.replaceChildren()
      if (!keep) {
        portfolio = undefined
        data = undefined
        index = 0
      }
    },
    gesture(action: 'tap' | 1 | -1) {
      if (request) return
      if (!data) {
        if (action === 'tap') void load()
        return
      }
      if (action === 'tap') return select(index)
      const length = data.rows.length + (data.more ? 1 : 0)
      if (!length) return
      index = (index + length + action) % length
      show(moversFrame(data, index))
    }
  }
}
