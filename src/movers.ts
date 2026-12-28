import type { Choice } from './menu.ts'
import { message } from './display.ts'
import { stockHistory } from './market.ts'
import { chartSymbol, hasUSChart, type Holding, type Portfolio } from './statement.ts'

const limit = 10
const months = ['january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december']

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
  failed?: string[]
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
  signal.throwIfAborted()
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
  const again = previous?.failed ?? []
  const checked = Math.min(eligible.size, offset + limit - again.length)
  const queue = [...again.map(symbol => [symbol, eligible.get(symbol)!] as const), ...[...eligible].slice(offset, checked)]
  const batch = queue.length
  const failed: string[] = []
  async function worker() {
    while (queue.length) {
      signal.throwIfAborted()
      const [symbol, { holding, price }] = queue.shift()!
      try {
        const { bars } = await stockHistory(symbol, 1440, signal)
        const { close, time } = bars.at(-1)!
        const day = (bar: { time: number }) => new Date(bar.time * 1000).toISOString().slice(0, 10)
        const date = day({ time })
        if (date <= since || time * 1000 > Date.now()) continue
        // A typed-in position holds what the user paid, not a market price, so start from that day's close.
        const typed = portfolio.source?.broker === 'manual' || (holding.average === price && holding.unrealized === 0)
        const base = typed ? bars.filter(bar => day(bar) <= since).at(-1)?.close : price
        if (!base) continue
        const percent = (close - base) / base * 100
        if (Number.isFinite(percent)) rows.push({ holding, price: base, close, date, percent })
      } catch {
        // Keep other symbols when the feed lacks history for a listing.
        signal.throwIfAborted()
        failed.push(symbol)
      }
    }
  }
  await Promise.all([worker(), worker()])
  signal.throwIfAborted()
  // A second failure of the same stock means the feed lacks it, not that the network is down.
  if (batch > again.length && failed.length === batch) throw Error('Could not reach daily prices. Check your connection and retry.')
  rows.sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent) || a.holding.symbol.localeCompare(b.holding.symbol))
  // Try each failure once more, so a rate limit does not drop a stock for good.
  const retry = failed.filter(symbol => !again.includes(symbol))
  const more = checked < eligible.size || !!retry.length
  const notes = []
  if (!rows.length) notes.push(failed.length ? 'Some prices failed to load and none had a newer close.' : 'No newer closes available. Try again later.')
  else if (rows.length < checked) notes.push(`${checked - rows.length} unavailable or unchanged since statement.`)
  if (more) notes.push(`Checked ${checked} of ${eligible.size} eligible stocks.`)
  return { since, rows, note: notes.join(' '), checked, failed: retry, more }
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

export function moversView(list: HTMLElement, show: (frame: HTMLCanvasElement) => void,
                           open: (holding: Holding) => void,
                           showRows: (title: string, choices: Choice[]) => void,
                           showMessage: (title: string, detail: string) => void) {
  let portfolio: Portfolio | undefined
  let data: Movers | undefined
  let index = 0
  let request: AbortController | undefined
  let failedBatch = false
  let rendered = false
  let loadedAt = 0

  function select(i: number) {
    if (!data) return
    index = i
    if (i === data.rows.length && data.more) {
      if (!request) void load()
    } else if (data.rows[i]) open(data.rows[i].holding)
  }

  function draw() {
    if (!data) return
    rendered = true
    renderMovers(list, data, select)
    const moreLabel = failedBatch ? 'Retry daily prices' : 'Check more holdings'
    if (data.more) {
      const more = document.createElement('button')
      more.textContent = moreLabel
      more.onclick = () => select(data!.rows.length)
      list.append(more)
    }
    const dates = new Set(data.rows.map(row => row.date))
    const choices: Choice[] = data.rows.map((row, i) => [
      row.holding.symbol + '    ' + change.format(row.percent) + '%    ' + '$' + row.close.toFixed(row.close >= 10 ? 2 : 5) + (dates.size > 1 ? '    ' + row.date : ''),
      () => select(i)
    ])
    if (data.more) choices.push([moreLabel, () => select(data!.rows.length)])
    if (choices.length) {
      const title = failedBatch ? 'Prices unavailable'
        : (dates.size === 1 ? data.since + ' to ' + data.rows[0].date : 'Since ' + data.since) + (data.note ? ' · Partial' : '')
      showRows(title, choices)
    }
    // Completion output must use the screen-aware native-menu channel. Unlike the
    // frame callback, that channel is ignored after Back has left Movers.
    else showMessage('No movers', data.note || 'No newer closes available.')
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
      loadedAt = Date.now()
      failedBatch = false
      index = 0
      draw()
    } catch {
      if (request !== controller) return
      failedBatch = !!data
      if (data) {
        draw()
      } else {
        const retry = document.createElement('button')
        retry.textContent = 'Retry daily prices'
        retry.onclick = load
        list.replaceChildren(retry)
        showRows('Prices unavailable', [['Retry daily prices', load]])
      }
    } finally {
      window.clearTimeout(timeout)
      if (request === controller) request = undefined
    }
  }

  return {
    start(statement: Portfolio) {
      if (portfolio !== statement) {
        request?.abort()
        request = undefined
        portfolio = statement
        data = undefined
        index = 0
        failedBatch = false
        rendered = false
      }
      if (data && Date.now() - loadedAt > 600_000) data = undefined
      if (data) {
        if (!rendered) draw()
      } else void load()
    },
    pause() {
      // The interrupted "Checking…" text has to be replaced when the phone comes back.
      if (request) rendered = false
      request?.abort()
      request = undefined
    },
    stop(keep: boolean) {
      request?.abort()
      request = undefined
      rendered = false
      list.replaceChildren()
      if (!keep) {
        portfolio = undefined
        data = undefined
        index = 0
        failedBatch = false
      }
    },
    nextQuote(direction: 1 | -1) {
      if (!data || data.rows.length < 2) return
      select((index + direction + data.rows.length) % data.rows.length)
    },
    gesture(action: 'tap' | 1 | -1) {
      if (!data) {
        if (!request && action === 'tap') void load()
        return
      }
      if (action === 'tap') return select(index)
      const length = data.rows.length + (data.more ? 1 : 0)
      if (!length) return
      index = (index + length + action) % length
      draw()
    }
  }
}
