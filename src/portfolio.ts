import { canvas, message } from './display.ts'
import { hasUSChart, parseStatement, type Amount, type Holding, type Portfolio } from './statement.ts'

type Metric = [string, Amount, boolean?]
type Render = (frame: HTMLCanvasElement, status: string) => void
export type Selection = { holding: Holding, account: string }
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
    ['Value', row.value], ['Unrealized', row.unrealized, true], ['Realized', row.realized, true]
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

function frame(data: Portfolio, page: number) {
  const row = data.holdings[page - 1]
  const items = row ? position(row) : metrics(data).slice(0, 6)
  const ctx = canvas().getContext('2d')!
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 576, 288)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 26px sans-serif'
  ctx.fillText(row ? row.name + ' · ' + row.currency : 'IBKR · ' + data.currency, 10, 29, 430)
  ctx.textAlign = 'right'
  ctx.font = 'bold 21px sans-serif'
  ctx.fillText(page ? page + ' / ' + data.holdings.length : 'Overview', 566, 29, 108)
  ctx.textAlign = 'left'
  items.forEach((item, index) => {
    const x = index % 2 * 288 + 10
    const y = 61 + Math.floor(index / 2) * 69
    ctx.fillStyle = '#aaa'
    ctx.font = '19px sans-serif'
    ctx.fillText(item[0], x, y)
    ctx.font = 'bold 30px sans-serif'
    ctx.fillStyle = 'white'
    ctx.fillText(format(item), x, y + 32, 267)
  })
  ctx.font = '18px sans-serif'
  ctx.fillText(data.period ? 'Statement · ' + data.period : 'Updated ' + new Date(data.asOf).toLocaleTimeString(), 10, 274, 410)
  if (row && canChart(row)) ctx.fillText('Tap for chart', 448, 274)
  if (!row && data.holdings.length) ctx.fillText('Swipe to view', 444, 274, 122)
  return ctx.canvas
}

export function portfolio(render: Render, open: (selection: Selection) => void) {
  const account = el('account') as HTMLSelectElement
  const file = el('statement') as HTMLInputElement
  const note = el('portfolioNote')
  const filter = el('filter') as HTMLInputElement
  const positions = el('positions')
  const paired = document.body.dataset.role !== 'standalone'
  let current: Portfolio | undefined
  let statement: Portfolio | undefined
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
    current = data
    page = Math.min(page, data.holdings.length)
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
    positions.replaceChildren(...data.holdings.map((row, index) => {
      const section = document.createElement('div')
      section.className = 'position'
      const title = document.createElement('h3')
      title.textContent = [row.name, row.exchange, row.currency].filter(Boolean).join(' · ')
      section.append(title)
      const action = document.createElement('button')
      action.textContent = canChart(row) ? 'Chart' : 'No chart'
      action.setAttribute('aria-label', action.textContent + ' for ' + row.symbol)
      action.disabled = !canChart(row)
      action.onclick = () => {
        page = index + 1
        open({ holding: row, account: data.selected })
      }
      section.append(action, ...position(row).filter(item => !data.period || item[1] !== null).map(cell))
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
    if (statement) return show(statement)
    if (!paired) {
      note.textContent = 'View your holdings and P&L from a statement.'
      render(message('IBKR portfolio', 'Choose a statement on iPhone'), 'Waiting for CSV')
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
  file.onchange = async () => {
    const input = file.files?.[0]
    file.value = ''
    if (!input) return
    try {
      if (input.size > 10 * 1024 * 1024) throw Error('Choose a CSV smaller than 10 MB.')
      statement = parseStatement(await input.text())
      filter.value = ''
      page = 0
      void refresh()
    } catch (error) {
      note.textContent = error instanceof Error ? error.message : 'Unable to import statement.'
    }
  }
  el('clearStatement').onclick = () => {
    statement = undefined
    filter.value = ''
    page = 0
    clear()
    void refresh()
  }
  return {
    stop,
    start() { active = true; void refresh() },
    gesture(action: 'tap' | number) {
      if (!current || !current.holdings.length) return
      const count = current.holdings.length + 1
      const holding = current.holdings[page - 1]
      if (action === 'tap' && holding && canChart(holding)) {
        open({ holding, account: current.selected })
        return
      }
      page = (page + (action === 'tap' ? 1 : action) + count) % count
      draw()
    }
  }
}
