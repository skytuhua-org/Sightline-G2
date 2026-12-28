import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { MenuPage } from './menu.ts'
import { parseFlex, syncFlex } from './flex.ts'
import { canvas } from './display.ts'
import { defaultPortfolio } from './defaultPortfolio.ts'
import { enabled, estimate, setKey, stopQuotes, watch } from './live.ts'
import { chartSymbol, hasUSChart, type Amount, type Holding, type Portfolio } from './statement.ts'
import { parseMappedPositionsCsv, UnknownBrokerCsvError, type ColumnMapping } from './brokers.ts'
import { removeHolding, upsertHolding, type HoldingInput } from './holdingEntry.ts'
import { mountPortfolioAdd } from './portfolioAdd.ts'
import { load, portfolioKey, rememberKey, save, unread } from './storage.ts'
import {
  hasOle2CompoundFileSignature, hasZipArchiveSignature, labelFlexPortfolio, parseCsvImport, portfolioContext,
  portfolioForStorage, suggestedMapping, validateStoredPortfolioDetailed
} from './portfolioImport.ts'

type Metric = [string, Amount, boolean?]
type Render = (frame: () => HTMLCanvasElement, status: string, stats?: MenuPage) => void
export type Selection = { holding: Holding, fromMovers?: boolean }
export const flexSyncDeadlineMs = 90_000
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
    [data.source?.broker === 'default' ? 'Total value' : 'Net liquidation', data.net], ['Daily P&L', data.daily, true],
    ['Unrealized P&L', data.unrealized, true], ['Realized P&L', data.realized, true],
    ['Cash', data.cash], ['Buying power', data.buyingPower], ['Available', data.available],
    ['Excess liquidity', data.excess], ['Maint. margin', data.margin]
  ]
  if (data.coverage) {
    for (const item of items) item[0] = (['Net liquidation', 'Total value', 'Daily P&L', 'Unrealized P&L'].includes(item[0]) ? 'Est. ' : 'Report ') + item[0]
  }
  return items.filter(item => item[1] !== null)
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
  if (/^(Net liquidation|Total value)$/.test(metric[0])) box.className = 'net'
  const label = document.createElement('span')
  label.textContent = metric[0]
  const value = document.createElement('strong')
  value.textContent = format(metric)
  if (metric[2] && metric[1]) value.className = metric[1] > 0 ? 'gain' : 'loss'
  box.append(label, value)
  return box
}

function statsPageCount(data: Portfolio) {
  return Math.max(1, Math.ceil(metrics(data).length / 6))
}

function frame(data: Portfolio, page: number) {
  const ctx = canvas().getContext('2d')!
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 576, 288)
  const statsPages = statsPageCount(data)
  const all = metrics(data)
  const items = all.slice(page * 6, page * 6 + 6)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 26px sans-serif'
  const suffix = data.currency ? ' · ' + data.currency : ''
  const source = data.source?.label ?? 'Portfolio' + suffix
  const heading = statsPages > 1 ? `${source} ${page + 1}/${statsPages}` : source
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
  ctx.fillText(data.period, 10, 274, 315)
  ctx.textAlign = 'right'
  ctx.fillText(data.holdings.length || statsPages > 1 ? 'Swipe · Tap for menu' : 'Tap for menu', 566, 274, 230)
  return ctx.canvas
}

export function portfolio(
  render: Render,
  open: (selection: Selection) => void,
  onReplace: () => void,
  hooks?: { getBridge?: () => EvenAppBridge | undefined, onVoiceStateChange?: () => void }
) {
  const file = el('statement') as HTMLInputElement
  const csv = el('csv') as HTMLTextAreaElement
  const paste = el('paste') as HTMLDetailsElement
  const mappingDetails = el('mapping') as HTMLDetailsElement
  const mappingFields = el('mappingFields')
  const mappingStatus = el('mappingStatus')
  const note = el('portfolioNote')
  const filter = el('filter') as HTMLInputElement
  const filterLabel = el('filterLabel')
  const positions = el('positions')
  const remember = el('rememberPortfolio') as HTMLInputElement
  let current: Portfolio | undefined
  let statement: Portfolio | undefined
  let renderedBalancesKey: string | undefined
  let rowKeys: string[] = []
  let storageNotice = ''
  let importError = ''
  const defaults = defaultPortfolio(() => refresh())
  try {
    const storedText = load(portfolioKey)
    remember.checked = load(rememberKey) !== 'off'
    const stored = validateStoredPortfolioDetailed(JSON.parse(storedText || 'null'))
    statement = stored.portfolio
    if (storedText !== null && !statement && !unread()) save(portfolioKey, null)
    if (stored.droppedHoldings) storageNotice = 'Some saved positions could not be restored.'
  } catch {
    if (!unread()) save(portfolioKey, null)
  }
  if (unread() && !statement) storageNotice = 'Your saved portfolio could not be read. Close and reopen Sightline.'
  function persist() {
    storageNotice = 'Saving…'
    let dropped = ''
    const done = (ok: boolean) => {
      storageNotice = ok ? dropped : remember.checked && statement
        ? 'Open in memory, but not saved on this device.'
        : 'Portfolio storage could not be updated on this device.'
      if (current) note.textContent = noteFor(current)
    }
    let text: string | null = null
    try {
      if (remember.checked && statement) {
        const clean = portfolioForStorage(statement)
        if (clean.holdings.length < statement.holdings.length) dropped = 'Some positions could not be saved.'
        text = JSON.stringify(clean)
      }
    } catch {
      save(portfolioKey, null)
      return done(false)
    }
    save(portfolioKey, text, done)
  }
  function noteFor(data: Portfolio) {
    if (importError) return importError
    const hint = statement ? '' : ' · One share of each' + (defaults.day ? ', prices from ' + defaults.day : '') +
      ' · Import your own to replace it'
    return portfolioContext(data) + hint + (storageNotice ? ' · ' + storageNotice : '')
  }
  remember.addEventListener('change', () => {
    save(rememberKey, remember.checked ? 'on' : 'off')
    persist()
    if (current) note.textContent = noteFor(current)
  })
  let page = 0
  let request: AbortController | undefined
  let active = false
  const clearButton = el('clearStatement') as HTMLButtonElement
  let clearArmed = false
  let clearTimer: number | undefined
  function resetClearConfirmation() {
    clearArmed = false
    if (clearTimer !== undefined) window.clearTimeout(clearTimer)
    clearTimer = undefined
    clearButton.textContent = 'Clear portfolio'
  }
  function armClearConfirmation() {
    clearArmed = true
    clearButton.textContent = 'Confirm clear'
    if (clearTimer !== undefined) window.clearTimeout(clearTimer)
    clearTimer = window.setTimeout(resetClearConfirmation, 4000)
  }
  const flex = el('flex') as HTMLDetailsElement
  const token = el('flexToken') as HTMLInputElement
  const query = el('flexQuery') as HTMLInputElement
  const sync = el('syncFlex') as HTMLButtonElement
  const progress = el('flexStatus')
  const priceKey = el('priceKey') as HTMLInputElement
  const priceStatus = el('priceStatus')
  const priceStatusState = el('priceStatusState')
  const priceStatusDetail = el('priceStatusDetail')
  let activeFinnhubKey = ''
  function writePriceStatus(state: string, detail = '') {
    if (priceStatusState.textContent !== state) priceStatusState.textContent = state
    priceStatusDetail.textContent = detail
  }
  function configure(value: string) {
    activeFinnhubKey = value.trim()
    setKey(value)
    priceKey.value = ''
    el('stopPrices').hidden = !enabled()
    el('connectPrices').textContent = enabled() ? 'Replace key' : 'Start quotes'
    priceStatus.hidden = !enabled()
    writePriceStatus(enabled() ? 'Open a US stock or import a portfolio.' : '')
  }
  el('connectPrices').onclick = () => {
    const key = priceKey.value.trim()
    if (!key) return priceKey.focus()
    if (key === token.value.trim()) {
      priceStatus.hidden = false
      writePriceStatus('That matches your IBKR Flex token. Enter your Finnhub API key instead.')
      return priceKey.focus()
    }
    configure(key)
    refresh()
  }
  el('stopPrices').onclick = () => {
    configure('')
    refresh()
    onReplace()
  }
  window.addEventListener('pagehide', () => configure(''))
  function track(data: Portfolio) {
    if (!enabled()) return show(data)
    const symbols = data.holdings.filter(hasUSChart).map(row => chartSymbol(row.symbol))
    watch(symbols, (prices, status) => {
      const view = estimate(data, prices)
      const { count, complete, oldest } = view.coverage!
      writePriceStatus(status, (status ? ' · ' : '') + count + '/' + data.holdings.length + ' recent' +
        (count ? ' · Oldest ' + new Date(oldest).toLocaleTimeString() : '') +
        (!complete ? ' · Totals need fresh quotes for all positions and a USD account.' : '') +
        (new Set(symbols).size > 50 ? ' First 50 eligible symbols only.' : ''))
      show(view)
    })
  }
  function cancelSync() {
    request?.abort()
    token.value = ''
    sync.disabled = false
    progress.textContent = ''
  }
  flex.ontoggle = () => { if (!flex.open) cancelSync() }
  window.addEventListener('pagehide', cancelSync)
  sync.onclick = async () => {
    if (!active || sync.disabled) return
    const controller = new AbortController()
    request = controller
    sync.disabled = true
    progress.textContent = 'Requesting your report from IBKR…'
    const timeout = window.setTimeout(() => controller.abort('timeout'), flexSyncDeadlineMs)
    try {
      const report = syncFlex(token.value.trim(), query.value.trim(), controller.signal)
      token.value = ''
      const data = await report
      if (active && !controller.signal.aborted) replaceStatement(labelFlexPortfolio(data))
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
    const status = portfolioContext(current)
    const pages = statsPageCount(current)
    const source = current.source?.label ?? 'Portfolio'
    const estimate = current.coverage && !/estimate/i.test(source) ? 'Est. · ' : ''
    const stats: MenuPage = {
      items: [],
      panel: {
        label: estimate + source + (pages > 1 ? ' ' + (Math.min(page, pages - 1) + 1) + '/' + pages : ''),
        title: [current.currency, current.coverage ? current.coverage.count + '/' + current.holdings.length + ' priced' : current.holdings.length + ' positions'].filter(Boolean).join('    '),
        rows: metrics(current).slice(page * 6, page * 6 + 6).map(item => [item[0], format(item)]),
        footer: [current.period, current.holdings.length || pages > 1 ? 'Swipe to browse' : 'Tap for Home'].filter(Boolean).join('   ·   ')
      }
    }
    const data = current
    render(() => frame(data, page), status, stats)
  }

  function positionRow(data: Portfolio, row: Holding, index: number) {
    const section = document.createElement('div')
    section.className = 'position'
    const details = document.createElement('details')
    details.id = 'position-' + index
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
    const moved = statement ? row.unrealized : row.daily ?? null
    change.textContent = format(['Unrealized', moved, true])
    change.setAttribute('aria-label', (statement ? 'Unrealized P&L ' : 'Day change ') + change.textContent)
    if (moved) change.className = moved > 0 ? 'gain' : 'loss'
    value.append(total, change)
    summary.append(name, value)
    const info = document.createElement('p')
    if (data.coverage) subtitle.textContent += row.quoteTime ? ' · ' + new Date(row.quoteTime).toLocaleTimeString() : ' · Report'
    info.textContent = [row.name, row.exchange, row.currency].filter(Boolean).join(' · ')
    const stats = document.createElement('div')
    stats.className = 'stats'
    stats.append(...position(row).filter(item => item[1] !== null).map(cell))
    details.append(summary, info, stats)
    if (data.source?.broker === 'manual' || /\+ manual$/.test(data.source?.label ?? '')) {
      const removeBtn = document.createElement('button')
      removeBtn.type = 'button'
      removeBtn.className = 'remove-holding'
      removeBtn.textContent = 'Remove position'
      removeBtn.setAttribute('aria-label', 'Remove ' + row.symbol + ' from holdings')
      removeBtn.onclick = () => {
        if (!statement) return
        const next = removeHolding(statement, row.symbol, index)
        if (next) replaceStatement(next)
        else clearPortfolioState()
      }
      details.append(removeBtn)
    }
    const action = document.createElement('button')
    action.textContent = hasUSChart(row) ? 'Chart' : 'No chart'
    action.setAttribute('aria-label', action.textContent + ' for ' + row.symbol)
    action.disabled = !hasUSChart(row)
    action.onclick = () => {
      open({ holding: row })
    }
    section.append(details, action)
    return section
  }

  function replaceRow(data: Portfolio, index: number) {
    const old = positions.children[index] as HTMLElement
    const next = positionRow(data, data.holdings[index], index)
    const controls = (row: HTMLElement) => Array.from(row.querySelectorAll<HTMLElement>('summary, button'))
    const focused = controls(old).indexOf(document.activeElement as HTMLElement)
    next.querySelector('details')!.open = old.querySelector('details')!.open
    next.hidden = old.hidden
    old.replaceWith(next)
    controls(next)[focused]?.focus()
  }

  function show(data: Portfolio) {
    current = data
    page = Math.min(page, statsPageCount(data) - 1)
    note.textContent = noteFor(data)
    el('importHelp').hidden = !!statement
    const balanceMetrics = metrics(data)
    const balancesKey = JSON.stringify(balanceMetrics)
    if (balancesKey !== renderedBalancesKey) {
      el('balances').replaceChildren(...balanceMetrics.map(cell))
      renderedBalancesKey = balancesKey
    }
    el('positionsTitle').hidden = false
    filterLabel.hidden = data.holdings.length < 5
    if (filterLabel.hidden) filter.value = ''
    // Live prices land here every two seconds, so only the rows that changed are replaced.
    const keys = data.holdings.map(row => JSON.stringify([row, !!data.coverage]))
    if (positions.children.length !== keys.length) {
      positions.replaceChildren(...data.holdings.map((row, index) => positionRow(data, row, index)))
    } else {
      keys.forEach((key, index) => { if (key !== rowKeys[index]) replaceRow(data, index) })
    }
    rowKeys = keys
    filterPositions()
    draw()
  }

  function clear() {
    current = undefined
    renderedBalancesKey = undefined
    rowKeys = []
    el('positions').replaceChildren()
    el('balances').replaceChildren()
    el('positionsTitle').hidden = true
    el('importHelp').hidden = false
    filterLabel.hidden = true
    note.textContent = ''
  }

  function stop() {
    importError = ''
    resetClearConfirmation()
    addController.cancelActiveVoice()
    priceKey.value = ''
    stopQuotes()
    defaults.stop()
    active = false
    cancelSync()
    hideMapping()
    clear()
  }

  function refresh() {
    if (!active) return
    el('clearStatement').hidden = !statement
    el('showMovers').hidden = !statement?.period || !statement.holdings.some(hasUSChart)
    const data = statement ?? defaults.data
    defaults.stop()
    // Live quotes only need the default prices once, as a base.
    if (!statement && !(enabled() && data.net !== null)) void defaults.start()
    track(data)
  }

  let unmappedCsv = ''
  const mappingSpec: [keyof ColumnMapping, string, boolean][] = [
    ['symbol', 'Symbol column', true],
    ['quantity', 'Quantity column', true],
    ['price', 'Price column (optional)', false],
    ['value', 'Market value column (optional)', false],
    ['average', 'Average cost column (optional)', false],
    ['name', 'Name column (optional)', false],
    ['currency', 'Currency column (optional)', false]
  ]

  function hideMapping() {
    unmappedCsv = ''
    mappingDetails.hidden = true
    mappingDetails.open = false
    mappingStatus.textContent = ''
    mappingFields.replaceChildren()
  }

  function showMapping(headers: string[]) {
    const suggestions = suggestedMapping(headers)
    mappingFields.replaceChildren(...mappingSpec.map(([key, labelText, required]) => {
      const row = document.createElement('p')
      const label = document.createElement('label')
      const caption = document.createElement('span')
      caption.textContent = labelText + ' '
      const select = document.createElement('select')
      select.id = 'map-' + key
      select.name = key
      select.required = required
      select.add(new Option(required ? 'Choose column' : 'Not imported', ''))
      for (const header of headers) select.add(new Option(header, header))
      const suggested = suggestions[key]
      if (suggested) select.value = suggested
      select.oninput = () => { mappingStatus.textContent = '' }
      label.append(caption, select)
      row.append(label)
      return row
    }))
    mappingDetails.hidden = false
    mappingDetails.open = true
    mappingDetails.querySelector('summary')?.focus()
  }

  function readMapping(): ColumnMapping | undefined {
    const value = (key: keyof ColumnMapping) => (el('map-' + key) as HTMLSelectElement).value
    const symbol = value('symbol')
    const quantity = value('quantity')
    if (!symbol || !quantity) {
      const missing = symbol ? 'quantity' : 'symbol'
      mappingStatus.textContent = `Map the ${missing} column before importing.`
      ;(el('map-' + missing) as HTMLSelectElement).focus()
      return undefined
    }
    const mapped: ColumnMapping = { symbol, quantity }
    for (const key of ['price', 'value', 'average', 'name', 'currency'] as const) {
      const selected = value(key)
      if (selected) mapped[key] = selected
    }
    return mapped
  }

  el('importMapped').onclick = () => {
    if (!unmappedCsv) {
      mappingStatus.textContent = 'Import an unrecognized CSV before mapping columns.'
      return
    }
    const mapped = readMapping()
    if (!mapped) return
    try {
      replaceStatement(parseMappedPositionsCsv(unmappedCsv, mapped))
    } catch (error) {
      mappingStatus.textContent = error instanceof Error ? error.message : 'Check the column mapping.'
    }
  }

  el('importStatement').onclick = () => file.click()
  function replaceStatement(data: Portfolio) {
    resetClearConfirmation()
    cancelSync()
    flex.open = false
    hideMapping()
    importError = ''
    statement = data
    persist()
    csv.value = ''
    paste.open = false
    filter.value = ''
    page = 0
    clear()
    refresh()
    onReplace()
  }
  function decodeBytes(bytes: ArrayBuffer) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      return new TextDecoder('windows-1252').decode(bytes)
    }
  }

  async function importStatement(input: Blob) {
    cancelSync()
    hideMapping()
    importError = ''
    let text = ''
    let mappingShown = false
    try {
      if (input.size > 10 * 1024 * 1024) throw Error('Choose a CSV or XML file smaller than 10 MB.')
      const bytes = await input.arrayBuffer()
      if (hasOle2CompoundFileSignature(bytes)) {
        throw Error('Excel xls files are not supported. Save or export the data as CSV instead.')
      }
      text = decodeBytes(bytes)
      if (!active) return
      if (text.startsWith('\u00d0\u00cf\u0011\u00e0')) {
        throw Error('Excel xls files are not supported. Save or export the data as CSV instead.')
      }
      if (text.trimStart().startsWith('%PDF-')) throw Error('PDFs are not supported. Export a positions or activity CSV instead.')
      if (hasZipArchiveSignature(text)) throw Error('Excel xlsx files are not supported. Save or export the data as CSV instead.')
      replaceStatement(text.trimStart().startsWith('<') ? labelFlexPortfolio(parseFlex(text)) : parseCsvImport(text))
    } catch (error) {
      if (error instanceof UnknownBrokerCsvError && error.headers.length) {
        unmappedCsv = text
        showMapping(error.headers)
        importError = error.message + ' Choose the position columns below.'
        mappingShown = true
      } else {
        importError = error instanceof Error ? error.message : 'Unable to import portfolio file.'
      }
      note.textContent = importError
    }
    if (!mappingShown) window.scrollTo(0, 0)
  }
  el('importText').onclick = () => importStatement(new Blob([csv.value]))
  file.onchange = () => {
    const input = file.files?.[0]
    file.value = ''
    if (input) void importStatement(input)
  }
  function addHolding(input: HoldingInput) {
    const next = upsertHolding(statement, input)
    replaceStatement(next)
  }

  const addController = mountPortfolioAdd({
    getBridge: () => hooks?.getBridge?.(),
    getFlexToken: () => token.value,
    getFinnhubKey: () => activeFinnhubKey || priceKey.value,
    onAddHolding: addHolding,
    onVoiceStateChange: hooks?.onVoiceStateChange
  })

  function clearPortfolioState() {
    resetClearConfirmation()
    cancelSync()
    configure('')
    importError = ''
    statement = undefined
    persist()
    hideMapping()
    csv.value = ''
    filter.value = ''
    page = 0
    clear()
    refresh()
    onReplace()
  }

  el('clearStatement').onclick = () => {
    if (!clearArmed) return armClearConfirmation()
    clearPortfolioState()
  }
  return {
    stop,
    pause() { cancelSync(); defaults.stop(); addController.cancelActiveVoice() },
    addHolding,
    promptForVoiceKey: () => addController.promptForVoiceKey(),
    prefillHolding: (symbol: string, latestPrice?: number) => addController.prefill(symbol, latestPrice),
    get current() { return current ?? statement ?? defaults.data },
    get statement() { return statement },
    start() { active = true; refresh() }
  }
}
