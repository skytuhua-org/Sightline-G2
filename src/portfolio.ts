import type { MenuPage } from './menu.ts'
import { parseFlex, syncFlex } from './flex.ts'
import { canvas, message } from './display.ts'
import { enabled, estimate, setKey, stopQuotes, watch } from './live.ts'
import { chartSymbol, hasUSChart, parseStatement, type Amount, type Holding, type Portfolio } from './statement.ts'

type Metric = [string, Amount, boolean?]
type Render = (frame: HTMLCanvasElement, status: string, stats?: MenuPage) => void
export type Selection = { holding: Holding, account: string, fromMovers?: boolean }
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
  if (data.coverage) {
    for (const item of items) item[0] = (['Net liquidation', 'Daily P&L', 'Unrealized P&L'].includes(item[0]) ? 'Est. ' : 'Report ') + item[0]
  }
  return items.filter(item => !data.period || item[1] !== null)
}

function position(row: Holding): Metric[] {
  return [
    ['Quantity', row.quantity], ['Price', row.price], ['Average', row.average],
    ['Value', row.value], ['Unrealized', row.unrealized, true],
    ...(row.daily != null ? [['Est. day P&L', row.daily, true] as Metric] : []),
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
  const ctx = canvas().getContext('2d')!
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 576, 288)
  const statsPages = statsPageCount(data)
  if (page >= statsPages) {
    const holdingIndex = page - statsPages
    const start = Math.floor(holdingIndex / 4) * 4
    ctx.font = 'bold 22px sans-serif'
    ctx.fillStyle = 'white'
    ctx.fillText('Portfolio charts', 9, 26)
    ctx.textAlign = 'right'
    ctx.fillText('Value', 355, 26)
    ctx.fillText('Unrealized P&L', 566, 26)
    data.holdings.slice(start, start + 4).forEach((row, index) => {
      const selected = holdingIndex === start + index
      const y = 37 + index * 53
      if (selected) {
        ctx.fillStyle = 'white'
        ctx.fillRect(1, y, 574, 51)
      }
      ctx.fillStyle = selected ? 'black' : 'white'
      ctx.textAlign = 'left'
      ctx.font = 'bold 24px sans-serif'
      ctx.fillText(row.symbol, 10, y + 22, 165)
      ctx.font = '18px sans-serif'
      ctx.fillText(format(['Quantity', row.quantity]) + ' · ' + row.currency, 10, y + 44, 165)
      ctx.textAlign = 'right'
      ctx.font = 'bold 25px sans-serif'
      ctx.fillText(format(['Value', row.value]), 355, y + 34, 168)
      ctx.fillText(format(['Unrealized', row.unrealized, true]), 566, y + 34, 200)
    })
    ctx.fillStyle = 'white'
    ctx.font = '20px sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText((holdingIndex + 1) + ' / ' + data.holdings.length, 10, 277)
    ctx.textAlign = 'right'
    const hint = canChart(data.holdings[holdingIndex]) ? 'Tap for chart' : 'No chart'
    ctx.fillText(hint, 566, 277)
    return ctx.canvas
  }
  const all = metrics(data)
  const items = all.slice(page * 6, page * 6 + 6)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 26px sans-serif'
  const account = data.accounts.find(a => a.key === data.selected)?.label ?? ''
  const heading = statsPages > 1 ? `Stats ${page + 1}/${statsPages} · ${data.currency}` : 'Portfolio · ' + data.currency + '  ' + account
  ctx.fillText(heading, 10, 29, 375)
  ctx.textAlign = 'right'
  ctx.font = 'bold 21px sans-serif'
  ctx.fillText(data.holdings.length + (data.holdings.length === 1 ? ' holding' : ' holdings'), 566, 29, 165)
  ctx.textAlign = 'left'
  items.forEach((item, index) => {
    const x = index % 2 * 288 + 10
    const y = 61 + Math.floor(index / 2) * 69
    ctx.fillStyle = '#aaa'
    ctx.font = '19px sans-serif'
    ctx.fillText(item[0], x, y)
    ctx.font = page === 0 && index === 0 ? 'bold 35px sans-serif' : 'bold 30px sans-serif'
    ctx.fillStyle = 'white'
    ctx.fillText(format(item), x, y + 32, 267)
  })
  ctx.font = '18px sans-serif'
  ctx.fillText(data.period ?? 'Updated ' + new Date(data.asOf).toLocaleTimeString(), 10, 274, 315)
  ctx.textAlign = 'right'
  ctx.fillText(data.holdings.length || statsPages > 1 ? 'Swipe · Tap for menu' : 'Tap for menu', 566, 274, 230)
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
  const flex = el('flex') as HTMLDetailsElement
  const token = el('flexToken') as HTMLInputElement
  const query = el('flexQuery') as HTMLInputElement
  const sync = el('syncFlex') as HTMLButtonElement
  const progress = el('flexStatus')
  flex.hidden = paired
  el('prices').hidden = paired
  const priceKey = el('priceKey') as HTMLInputElement
  const priceStatus = el('priceStatus')
  function configure(value: string) {
    setKey(value)
    priceKey.value = ''
    el('stopPrices').hidden = !enabled()
    el('connectPrices').textContent = enabled() ? 'Replace key' : 'Start quotes'
    priceStatus.hidden = !enabled()
    priceStatus.textContent = enabled() ? 'Open a US stock or load a statement.' : ''
  }
  el('connectPrices').onclick = () => {
    if (!priceKey.value.trim()) return priceKey.focus()
    configure(priceKey.value)
    if (statement) track(statement)
  }
  el('stopPrices').onclick = () => {
    configure('')
    if (statement) show(statement)
  }
  window.addEventListener('pagehide', () => configure(''))
  function track(data: Portfolio) {
    if (!enabled()) return show(data)
    const symbols = data.holdings.filter(hasUSChart).map(row => chartSymbol(row.symbol))
    watch(symbols, (prices, status) => {
      const view = estimate(data, prices)
      const { count, complete, oldest } = view.coverage!
      priceStatus.textContent = status + ' · ' + count + '/' + data.holdings.length + ' recent' +
        (count ? ' · Oldest ' + new Date(oldest).toLocaleTimeString() : '') +
        (!complete ? ' · Totals need fresh quotes for all positions and a USD account.' : '') +
        (new Set(symbols).size > 50 ? ' First 50 eligible symbols only.' : '')
      show(view)
    })
  }
  function cancelSync() {
    if (paired) return
    request?.abort()
    token.value = ''
    sync.disabled = false
    progress.textContent = ''
  }
  flex.ontoggle = () => { if (!flex.open) cancelSync() }
  window.addEventListener('pagehide', cancelSync)
  sync.onclick = async () => {
    if (paired || !active || sync.disabled) return
    const controller = new AbortController()
    request = controller
    sync.disabled = true
    progress.textContent = 'Requesting your report from IBKR…'
    const timeout = window.setTimeout(() => controller.abort('timeout'), 45000)
    try {
      const report = syncFlex(token.value.trim(), query.value.trim(), controller.signal)
      token.value = ''
      const data = await report
      if (active && !controller.signal.aborted) replaceStatement(data)
    } catch (error) {
      if (controller.signal.reason === 'timeout') progress.textContent = 'IBKR timed out. Try again later.'
      else if (!controller.signal.aborted) progress.textContent = error instanceof Error ? error.message : 'Sync failed.'
    } finally {
      clearTimeout(timeout)
      if (request === controller) sync.disabled = false
    }
  }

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
    const pages = statsPageCount(current)
    const stats: MenuPage = {
      items: [],
      panel: {
        label: (current.coverage ? 'Est. ' : 'Portfolio ') + (Math.min(page, pages - 1) + 1) + '/' + pages,
        title: current.currency + '    ' + (current.coverage ? current.coverage.count + '/' + current.holdings.length + ' priced' : current.holdings.length + ' positions'),
        rows: metrics(current).slice(page * 6, page * 6 + 6).map(item => [item[0], format(item)]),
        footer: (current.period ?? 'Updated ' + new Date(current.asOf).toLocaleTimeString()) + '   ·   Tap for menu'
      }
    }
    render(frame(current, page), status, stats)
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
      if (data.coverage) subtitle.textContent += row.quoteTime ? ' · ' + new Date(row.quoteTime).toLocaleTimeString() : ' · Report'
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
    stopQuotes()
    active = false
    cancelSync()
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
    if (statement) return track(statement)
    if (!paired) {
      note.textContent = 'Sync a snapshot from IBKR Flex or import a statement. Use Finnhub for estimated US stock values.'
      render(message('No IBKR portfolio yet', 'Sync on iPhone · Tap for menu'), 'Waiting for portfolio')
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
    page = 0
    filter.value = ''
    clear()
    void refresh()
  }
  el('reload').onclick = refresh
  el('importStatement').onclick = () => file.click()
  function replaceStatement(data: Portfolio) {
    cancelSync()
    flex.open = false
    statement = data
    persist(statement)
    csv.value = ''
    paste.open = false
    filter.value = ''
    page = 0
    clear()
    void refresh()
  }
  async function importStatement(input: Blob) {
    cancelSync()
    try {
      if (input.size > 10 * 1024 * 1024) throw Error('Choose a CSV smaller than 10 MB.')
      const text = await input.text()
      if (!active) return
      replaceStatement(text.trimStart().startsWith('<') ? parseFlex(text) : parseStatement(text))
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
    cancelSync()
    configure('')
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
    get current() { return current ?? statement },
    get statement() { return statement },
    get canRefresh() { return paired && !statement },
    get overview() { return !current || page < statsPageCount(current) },
    get accounts() { return current?.accounts ?? [] },
    chooseAccount(key: string) {
      account.value = key
      account.dispatchEvent(new Event('change'))
    },
    reset() { page = 0; draw() },
    openHoldings() {
      if (!current?.holdings.length) {
        page = 0
        if (!current) render(message('No portfolio charts yet', 'Sync on iPhone · Tap for menu'), 'Waiting for portfolio')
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
