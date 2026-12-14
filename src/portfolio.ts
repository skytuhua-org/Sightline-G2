import { heading, rowInk, rule, surface, text } from './hud.ts'
import { message } from './display.ts'
import { hasUSChart, parseStatement, type Amount, type Holding, type Portfolio } from './statement.ts'

type Metric = [string, Amount, boolean?]
type Render = (frame: HTMLCanvasElement, status: string) => void
export type Selection = { holding: Holding, account: string, fromMovers?: boolean, pickerOffset?: number }
const el = (id: string) => document.getElementById(id)!

function format([label, value, signed]: Metric) {
  if (value === null) return '—'
  const digits = label === 'Quantity' ? 6 : 2
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits === 2 ? 2 : 0, maximumFractionDigits: digits,
    signDisplay: signed ? 'exceptZero' : 'auto'
  })
}

function metrics(data: Portfolio): Metric[] {
  const items: Metric[] = [
    ['Net liquidation', data.net], ['Daily P&L', data.daily, true],
    ['Unrealized P&L', data.unrealized, true], ['Realized P&L', data.realized, true],
    ['Cash', data.cash], ['Buying power', data.buyingPower], ['Available', data.available],
    ['Excess liquidity', data.excess], ['Maint. margin', data.margin]
  ]
  return items.filter(item => !data.period || item[1] !== null)
}

function position(row: Holding): Metric[] {
  return [
    ['Quantity', row.quantity], ['Price', row.price], ['Average', row.average],
    ['Value', row.value], ['Unrealized', row.unrealized, true],
    [row.realizedCurrency ? 'Realized (' + row.realizedCurrency + ')' : 'Realized', row.realized, true]
  ]
}

function cell(metric: Metric) {
  const box = document.createElement('div')
  if (metric[0] === 'Net liquidation') box.className = 'net'
  const label = document.createElement('span')
  label.textContent = metric[0]
  const value = document.createElement('strong')
  value.textContent = format(metric)
  if (metric[2] && metric[1]) value.className = metric[1] > 0 ? 'gain' : 'loss'
  box.append(label, value)
  return box
}

function canChart(row: Holding) {
  return !!row.contractId || hasUSChart(row)
}

function statsPageCount(data: Portfolio) {
  return Math.max(1, Math.ceil(metrics(data).length / 6))
}

function frame(data: Portfolio, page: number) {
  const ctx = surface()
  const statsPages = statsPageCount(data)
  if (page >= statsPages) {
    const holdingIndex = page - statsPages
    const start = Math.floor(holdingIndex / 4) * 4
    text(ctx, 'Holdings  ' + (holdingIndex + 1) + '/' + data.holdings.length, 12, 23, 205, 24)
    text(ctx, 'Value', 367, 23, 134, 21, '#ccc', 'right')
    text(ctx, 'Unrealized P&L', 558, 23, 180, 21, '#ccc', 'right')
    rule(ctx, 44)
    data.holdings.slice(start, start + 4).forEach((row, index) => {
      const top = 51 + index * 58
      const ink = rowInk(ctx, top, holdingIndex === start + index)
      text(ctx, row.symbol, 17, top + 17, 176, 24, ink)
      const detail = canChart(row) ? format(['Quantity', row.quantity]) + ' × ' + format(['Price', row.price]) : 'No chart'
      text(ctx, detail + ' ' + row.currency, 17, top + 40, 188, 18, ink, 'left', false)
      text(ctx, format(['Value', row.value]), 367, top + 27, 156, 25, ink, 'right')
      text(ctx, format(['Unrealized', row.unrealized, true]), 558, top + 27, 180, 25, ink, 'right')
    })
    return ctx.canvas
  }

  const items = metrics(data).slice(page * 6, page * 6 + 6)
  const pageLabel = statsPages > 1 ? '   ' + (page + 1) + '/' + statsPages : ''
  const when = data.period?.split(' - ').at(-1) ?? new Date(data.asOf).toLocaleTimeString()
  const account = data.accounts.length > 1 ? data.accounts.find(a => a.key === data.selected)?.label : undefined
  heading(ctx, (account ?? 'Account') + ' · ' + data.currency + pageLabel, when)
  if (!items.length) {
    text(ctx, 'No balance summary in statement', 12, 123, 550, 27)
    text(ctx, 'Swipe for holdings', 12, 172, 550, 23, '#ccc')
  }
  if (items.length <= 3) {
    items.forEach((item, index) => {
      const y = 86 + index * 80
      text(ctx, item[0], 12, y, 215, 23, '#ccc')
      text(ctx, format(item), 563, y, 325, 34, '#fff', 'right')
      if (index < items.length - 1) rule(ctx, y + 38)
    })
  } else {
    const rowHeight = items.length === 4 ? 118 : 80
    items.forEach((item, index) => {
      const x = index % 2 === 0 ? 12 : 304
      const middle = 45 + (Math.floor(index / 2) + .5) * rowHeight
      text(ctx, item[0], x, middle - 17, 260, 20, '#bbb', 'left', false)
      text(ctx, format(item), x, middle + 14, 260, 32)
    })
    ctx.fillStyle = '#555'
    ctx.fillRect(287, 57, 1, 218)
  }
  return ctx.canvas
}

export function portfolio(render: Render, open: (selection: Selection) => void) {
  const account = el('account') as HTMLSelectElement
  const file = el('statement') as HTMLInputElement
  const csv = el('csv') as HTMLTextAreaElement
  const paste = el('paste') as HTMLDetailsElement
  const note = el('portfolioNote')
  const filter = el('filter') as HTMLInputElement
  const positions = el('positions')
  const storageKey = 'sightline.portfolio.v1'
  const paired = document.body.dataset.role !== 'standalone'
  let current: Portfolio | undefined
  let statement: Portfolio | undefined
  let lastAccount: Portfolio | undefined
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (saved && Array.isArray(saved.holdings) && typeof saved.currency === 'string') statement = saved
  } catch {}
  function persist(data: Portfolio | undefined) {
    try {
      if (data) localStorage.setItem(storageKey, JSON.stringify(data))
      else localStorage.removeItem(storageKey)
    } catch {}
  }
  let page = 0
  let timer: number
  let request: AbortController | undefined
  let active = false

  function filterPositions() {
    if (!current) return
    const search = filter.value.trim().toUpperCase()
    let matches = 0
    current.holdings.forEach((row, index) => {
      const match = (row.symbol + ' ' + row.name).toUpperCase().includes(search)
      if (match) matches++
      const position = positions.children[index] as HTMLElement
      position.hidden = !match
    })
    el('positionsTitle').textContent = matches || !search ? 'Positions · ' + matches : 'No matching positions'
  }
  filter.oninput = filterPositions

  function draw() {
    if (!current || !active) return
    const status = current.period ? 'IBKR statement · ' + current.period : 'IBKR · ' + current.currency + ' · ' + account.selectedOptions[0].text
    render(frame(current, page), status)
  }

  function show(data: Portfolio) {
    const oldStats = current ? statsPageCount(current) : 1
    const previous = current && page >= oldStats ? current.holdings[page - oldStats] : undefined
    current = data
    const statsPages = statsPageCount(data)
    if (previous) {
      const idx = data.holdings.findIndex(row => row.symbol === previous.symbol &&
        row.contractId === previous.contractId && row.currency === previous.currency)
      page = idx >= 0 ? statsPages + idx : 0
    } else page = Math.min(page, statsPages + data.holdings.length - 1)
    account.replaceChildren(...data.accounts.map(a => new Option(a.label, a.key)))
    account.value = data.selected
    account.disabled = data.accounts.length < 2
    const when = data.period ? 'Statement · ' + data.period : 'Checked ' + new Date(data.asOf).toLocaleTimeString()
    note.textContent = data.currency + ' · ' + when + (data.period ? '' : ' · Refreshes every 20s')
    el('importHelp').hidden = true
    el('balances').replaceChildren(...metrics(data).map(cell))
    el('positionsTitle').hidden = false
    filter.hidden = data.holdings.length < 5
    if (filter.hidden) filter.value = ''
    const expanded = new Set(Array.from(positions.querySelectorAll('details[open]'), item => item.id))
    positions.replaceChildren(...data.holdings.map((row, index) => {
      const section = document.createElement('div')
      section.className = 'position'
      const details = document.createElement('details')
      details.id = 'position-' + (row.contractId ?? index)
      details.open = expanded.has(details.id)
      const summary = document.createElement('summary')
      const title = document.createElement('strong')
      title.textContent = row.symbol
      const subtitle = document.createElement('span')
      subtitle.textContent = format(['Quantity', row.quantity]) + ' × ' + format(['Price', row.price]) + ' ' + row.currency
      const name = document.createElement('div')
      name.append(title, subtitle)
      const value = document.createElement('div')
      const total = document.createElement('strong')
      total.textContent = format(['Value', row.value])
      const change = document.createElement('span')
      change.textContent = format(['Unrealized', row.unrealized, true])
      change.setAttribute('aria-label', 'Unrealized P&L ' + change.textContent)
      if (row.unrealized) change.className = row.unrealized > 0 ? 'gain' : 'loss'
      value.append(total, change)
      summary.append(name, value)
      const info = document.createElement('p')
      info.textContent = [row.name, row.exchange, row.currency].filter(Boolean).join(' · ')
      const stats = document.createElement('div')
      stats.className = 'stats'
      stats.append(...position(row).filter(item => !data.period || item[1] !== null).map(cell))
      details.append(summary, info, stats)
      const action = document.createElement('button')
      action.textContent = canChart(row) ? 'Chart' : 'No chart'
      action.setAttribute('aria-label', action.textContent + ' for ' + row.symbol)
      action.disabled = !canChart(row)
      action.onclick = () => {
        page = statsPageCount(data) + index
        open({ holding: row, account: data.selected })
      }
      section.append(details, action)
      return section
    }))
    filterPositions()
    draw()
  }

  function clear() {
    current = undefined
    el('positions').replaceChildren()
    el('balances').replaceChildren()
    el('positionsTitle').hidden = true
    el('importHelp').hidden = false
    filter.hidden = true
    note.textContent = ''
  }

  function stop() {
    active = false
    clearTimeout(timer)
    request?.abort()
    clear()
  }

  async function refresh() {
    if (!active) return
    clearTimeout(timer)
    request?.abort()
    el('gateway').hidden = !!statement || !paired
    el('clearStatement').hidden = !statement
    el('showMovers').hidden = !statement?.holdings.some(hasUSChart)
    if (statement) return show(statement)
    if (!paired) {
      note.textContent = 'Import an IBKR CSV statement on iPhone, or pair with desktop Gateway.'
      render(message('No IBKR portfolio yet', 'Import CSV on iPhone · Tap for menu'), 'Waiting for CSV')
      return
    }
    if (!current) {
      note.textContent = 'Connecting to IBKR…'
      render(message('IBKR portfolio', 'Checking Gateway…'), 'Connecting')
    }
    const controller = new AbortController()
    request = controller
    const timeout = window.setTimeout(() => controller.abort('timeout'), 21000)
    try {
      const path = './portfolio' + (account.value ? '/' + account.value : '')
      const response = await fetch(path, { headers: { 'X-Sightline': 'portfolio' }, signal: controller.signal })
      if (response.status === 404) throw Error('Scan the latest QR code to reconnect.')
      const data = await response.json()
      if (controller.signal.aborted) return
      if (!response.ok) throw Error(data.error)
      lastAccount = data
      persist(data)
      show(data)
    } catch (error) {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return
      clear()
      const reason = controller.signal.aborted || error instanceof TypeError ? 'Check your desktop connection and tap Refresh.'
        : error instanceof Error ? error.message : 'Check the desktop connection.'
      note.textContent = reason
      render(message('IBKR portfolio', reason), 'Portfolio unavailable · retrying')
    } finally {
      clearTimeout(timeout)
      if (active && request === controller && !statement) timer = window.setTimeout(refresh, 20000)
    }
  }

  account.onchange = () => {
    lastAccount = undefined
    page = 0
    filter.value = ''
    clear()
    void refresh()
  }
  el('reload').onclick = refresh
  el('importStatement').onclick = () => file.click()
  async function importStatement(input: Blob) {
    try {
      if (input.size > 10 * 1024 * 1024) throw Error('Choose a CSV smaller than 10 MB.')
      const text = await input.text()
      if (!active) return
      statement = parseStatement(text)
      lastAccount = undefined
      persist(statement)
      csv.value = ''
      paste.open = false
      filter.value = ''
      page = 0
      clear()
      void refresh()
    } catch (error) {
      note.textContent = error instanceof Error ? error.message : 'Unable to import statement.'
    }
    window.scrollTo(0, 0)
  }
  el('importText').onclick = () => importStatement(new Blob([csv.value]))
  file.onchange = () => {
    const input = file.files?.[0]
    file.value = ''
    if (input) void importStatement(input)
  }
  el('clearStatement').onclick = () => {
    statement = undefined
    persist(undefined)
    csv.value = ''
    filter.value = ''
    page = 0
    clear()
    void refresh()
  }
  return {
    stop,
    get current() { return current ?? statement ?? lastAccount },
    get statement() { return statement },
    get canRefresh() { return paired && !statement },
    get overview() { return !current || page < statsPageCount(current) },
    get accounts() { return (current ?? lastAccount)?.accounts ?? [] },
    chooseAccount(key: string) {
      account.value = key
      account.dispatchEvent(new Event('change'))
    },
    focusHolding(data: Portfolio, index: number) {
      page = statsPageCount(data) + index
    },
    reset() { page = 0; draw() },
    openHoldings() {
      if (!current?.holdings.length) {
        page = 0
        if (!current) render(message('No portfolio charts yet', 'Import IBKR CSV on iPhone · Tap for menu'), 'Waiting for CSV')
        else draw()
        return
      }
      page = statsPageCount(current)
      draw()
    },
    start() { active = true; void refresh() },
    gesture(action: 'tap' | number) {
      if (!current) return
      const statsPages = statsPageCount(current)
      const count = statsPages + current.holdings.length
      if (count <= 0) return
      const holding = page >= statsPages ? current.holdings[page - statsPages] : undefined
      if (action === 'tap') {
        if (holding && canChart(holding)) open({ holding, account: current.selected })
        return
      }
      page = (page + action + count) % count
      draw()
    }
  }
}
