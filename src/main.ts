import { enabled, fresh, stopQuotes, watch, type Price } from './live.ts'
import { mountAlerts, type PriceAlert } from './alerts.ts'
import { createFavorites, type Favorite } from './favorites.ts'
import { indicatorData, indicators, type Indicator } from './indicators.ts'
import { intervals, recentHistory, type Candle } from './market.ts'
import {
  barSizes, chartPeriods, findBarSizeSpec, findPeriodSpec, minZoomBars,
  resolveBarSizeChange, resolvePeriodChange, visibleBarCount, zoomInBars, zoomOutBars, type PeriodKey
} from './chartPeriods.ts'
import { chartSymbol, hasUSChart } from './statement.ts'
import { portfolio, type Selection } from './portfolio.ts'
import stocks from '../ibkr-symbols.json'
import { decode, message, snapshotFrame, plot, preview, quote } from './display.ts'
import { glasses } from './glasses.ts'
import { glassMenu, portfolioPanel, type Choice, type MenuPage, type Panel } from './menu.ts'
import { marketOverview } from './overview.ts'
import { moversView } from './movers.ts'
import { navigation } from './navigation.ts'
import { findMarket } from './search.ts'
import { albumSnapshotDataUrl } from './snapshot.ts'
import { chartKey, load, save } from './storage.ts'
import { cachedChartFrame } from './chartCache.ts'
import { bindStockAutocomplete } from './autocomplete.ts'
import { createG2VoiceFlows } from './g2Voice.ts'
import { normalizeTicker } from './stocks.ts'
import { startVoiceCapture, voiceEnabled, type VoiceCaptureSession } from './voice.ts'

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const symbol = element<HTMLSelectElement>('symbol')
const barSizeSelect = element<HTMLSelectElement>('barSize')
for (const spec of barSizes) barSizeSelect.add(new Option(`${spec.label} · ${spec.name}`, String(spec.minutes)))
barSizeSelect.value = '15'
barSizeSelect.onchange = () => changeBarSize(Number(barSizeSelect.value))
const zoomOutBtn = element<HTMLButtonElement>('zoomOut')
const zoomInBtn = element<HTMLButtonElement>('zoomIn')
const zoomBadge = element('zoomBadge')
const indicatorSelect = element<HTMLSelectElement>('indicator')
const indicatorNames = { none: 'Off', sma: 'SMA 20', rsi: 'RSI 14', volume: 'Volume' }
let indicator: Indicator = 'none'
for (const key of indicators) indicatorSelect.add(new Option(indicatorNames[key], key))
indicatorSelect.onchange = () => changeIndicator(indicatorSelect.value as Indicator)
const error = element('error')
const file = element<HTMLInputElement>('file')
const device = element('device')
const openChart = element<HTMLAnchorElement>('open')
const query = element<HTMLInputElement>('query')
const searchStatus = element('searchStatus')
const latestBar = element('bar')
const screen = element<HTMLCanvasElement>('glass')
const previewToggle = element('previewToggle')
let phoneChart: ReturnType<typeof plot> | undefined
let phoneChartKey = ''
let portfolioFrame: (() => HTMLCanvasElement) | undefined
const expand = element('expand')
function expandChart(expanded: boolean) {
  document.body.classList.toggle('expanded', expanded)
  expand.setAttribute('aria-pressed', String(expanded))
  expand.setAttribute('aria-label', expanded ? 'Exit full screen' : 'Expand chart')
}
expand.onclick = () => expandChart(!document.body.classList.contains('expanded'))
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  if (noticeTimer !== undefined) return dismissAlert()
  expandChart(false)
})

previewToggle.onclick = () => {
  const panel = element('display')
  panel.hidden = !panel.hidden
  if (!panel.hidden && portfolioFrame) preview(screen, portfolioFrame())
  previewToggle.setAttribute('aria-expanded', String(!panel.hidden))
  previewToggle.textContent = panel.hidden ? 'G2 preview' : 'Hide preview'
}

let mode = 'market'
let selected: Selection | undefined
const nav = navigation()
let currentPeriod: PeriodKey = '5D'
let barMinutes = 15
let zoomBars: number | undefined
let loadedHistoryCount = 0
let style = 'candles'
let request: AbortController | undefined
let refresh: number
let savedSnapshot: HTMLCanvasElement | undefined
let lastSymbol: string | undefined
let lastClosePrice: number | undefined
let redraw: (() => void) | undefined
// The view built from downloaded bars, shown again when a live price goes stale.
let history: GlassView | undefined
type GlassView = HTMLCanvasElement | MenuPage
let lastFrame: GlassView | undefined
let glassesFrame: HTMLCanvasElement | undefined
let glassesList: MenuPage | undefined
let noticeTimer: number | undefined
const notifications: PriceAlert[] = []
const menu = glassMenu(page => {
  // More… and Back page locally. Keep the actual page even after a data refresh.
  nav.offset = menu.offset
  showListOnGlasses(page)
})
const favorites = createFavorites()
function graphical() { return nav.contains('chart') }
function standalone() { return !selected && !nav.contains('overview') && !nav.contains('favorites') }

function currentMarket(): Favorite {
  return { provider: 'stock', symbol: symbol.value }
}

function openFavorite(item: Favorite) {
  selected = undefined
  query.value = ''
  populateSymbols(item.symbol)
  setMode('market')
  window.scrollTo(0, 0)
}

favorites.mount(element('favorites'), element('favorite'),
  () => mode === 'market' ? currentMarket() : undefined,
  item => {
    nav.reset('home', 'favorites', 'quote')
    openFavorite(item)
  },
  {
    getBridge: () => output.bridge,
    onNeedVoiceKey: () => {
      nav.reset()
      setMode('portfolio')
      dashboard.promptForVoiceKey()
    }
  })

function showOnGlasses(frame: GlassView) {
  if ('panel' in frame) return showListOnGlasses(frame)
  glassesList = undefined
  glassesFrame = frame
  if (noticeTimer === undefined) output.show(frame)
}

function showListOnGlasses(page: MenuPage) {
  glassesList = page
  if (noticeTimer === undefined) output.showList(page)
}

let noticeReturnFocus: HTMLElement | undefined
document.addEventListener('focusin', event => {
  const target = event.target
  if (target instanceof HTMLElement && !target.closest('#notice')) noticeReturnFocus = target
})

function restoreNoticeFocus() {
  const currentMode = document.querySelector<HTMLElement>('#mode button[aria-current="true"]')
  const fallback = bell.hidden ? currentMode : bell
  const target = noticeReturnFocus?.isConnected && !noticeReturnFocus.matches(':disabled') &&
    noticeReturnFocus.getClientRects().length ? noticeReturnFocus : fallback
  target?.focus()
}

function dismissAlert() {
  clearTimeout(noticeTimer)
  noticeTimer = undefined
  if (notifications.length) return showNextAlert()
  const notice = element('notice')
  const refocus = document.activeElement === notice
  notice.hidden = true
  element('noticeLabel').textContent = ''
  element('noticeStatus').textContent = ''
  if (refocus) restoreNoticeFocus()
  if (glassesList) output.showList(glassesList)
  else if (glassesFrame) output.show(glassesFrame)
}

function showNextAlert() {
  const alert = notifications.shift()!
  const title = alert.symbol + ' reached $' + alert.price
  const detail = (alert.direction === 'above' ? 'At or above $' : 'At or below $') + alert.target
  const notice = element('notice')
  const text = title + ' · ' + detail
  element('noticeLabel').textContent = text
  element('noticeStatus').textContent = text + '. Dismiss notification.'
  notice.hidden = false
  output.show(message(title, detail))
  noticeTimer = window.setTimeout(dismissAlert, 8000)
}

const alerts = mountAlerts(element('alertPanel'), alert => {
  notifications.push(alert)
  if (noticeTimer === undefined) showNextAlert()
})
element('notice').onclick = dismissAlert
const bell = element('bell')
function showAlerts(open: boolean) {
  element('alertPanel').hidden = !open
  bell.setAttribute('aria-expanded', String(open))
}
bell.onclick = () => showAlerts(element('alertPanel').hidden)

function populateSymbols(preferred?: string) {
  const list = [...stocks]
  if (preferred && !list.includes(preferred)) list.unshift(preferred)
  symbol.replaceChildren(...list.map(name => new Option(name, name)))
  if (preferred) symbol.value = preferred
}
populateSymbols()
for (const spec of chartPeriods) {
  const button = document.createElement('button')
  button.type = 'button'
  button.value = spec.key
  button.textContent = spec.key
  button.setAttribute('aria-label', spec.name)
  element('period').append(button)
}

function pressed(id: string, value: string) {
  for (const button of element(id).querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.value === value))
  }
}

const output = glasses((status, ready) => {
  device.textContent = status
  device.classList.toggle('ready', ready)
}, action => {
  if (action === 'cancel') {
    g2Voice.interrupt()
    return
  }
  if (noticeTimer !== undefined) {
    if (action === 'tap' || action === 'back' || typeof action === 'object') dismissAlert()
    return
  }
  if (action === 'hold') {
    g2Voice.stop()
    if (nav.screen !== 'home') openHomeMenu()
    return
  }
  if (action === 'release') return
  if (typeof action === 'object') {
    if (menu.active) menu.select(action.select)
    return
  }
  if (action === 'back') {
    if (nav.screen === 'home') return confirmExit()
    if (menu.active) return menu.back()
    g2Voice.stop() // The microphone may still be opening, with no menu up yet.
    return goBack()
  }
  if (menu.active) return menu.navigate(action)
  if (mode === 'image' && action === 'tap') return openHomeMenu()
  if (mode === 'overview') return overview.gesture(action)
  if (mode === 'movers') return movers.gesture(action)
  if (mode !== 'market') return
  query.value = ''
  if (action === 'tap') {
    nav.push('options')
    return openMenu()
  }
  // Keep the list's order, even after the phone has switched to chart mode.
  if (nav.contains('overview')) return overview.nextQuote(action)
  if (selected?.fromMovers) return movers.nextQuote(action)
  if (selected) {
    const holdings = dashboard.current.holdings.filter(hasUSChart)
    if (holdings.length < 2) return
    const symbol = selected.holding.symbol
    const index = holdings.findIndex(row => row.symbol === symbol)
    const holding = holdings[(index + action + holdings.length) % holdings.length]
    openHolding({ holding })
    return
  }
  if (nav.contains('favorites')) {
    const next = favorites.next(currentMarket(), action)
    if (!next) return goBack()
    if (next.symbol !== symbol.value) openFavorite(next)
    return
  }
  symbol.selectedIndex = (symbol.selectedIndex + action + symbol.length) % symbol.length
  selectMarket()
})

function returnToView() {
  if (lastFrame) showOnGlasses(lastFrame)
}

function resumeMarket() {
  nav.reset('home', 'quote')
  selected = undefined
  populateSymbols(lastSymbol)
  setMode('market')
}

function chooseSetting(label: string, value: string, choices: Choice[]) {
  nav.push('setting')
  menu.open({ label, title: value, rows: [[symbol.value, ''], ['Double tap to go back', '']] }, choices, goBack)
}

function periodCap(available = loadedHistoryCount) {
  const target = visibleBarCount(currentPeriod, barMinutes)
  return available > 0 ? Math.min(target, available) : target
}

function activeVisibleBars(available = loadedHistoryCount) {
  const cap = periodCap(available)
  return zoomBars !== undefined ? Math.min(cap, Math.max(minZoomBars, zoomBars)) : cap
}

function syncZoomControls(available = loadedHistoryCount) {
  const cap = periodCap(available)
  const count = activeVisibleBars(available)
  zoomInBtn.disabled = count <= minZoomBars
  zoomOutBtn.disabled = count >= cap
  zoomBadge.textContent = zoomBars !== undefined && count < cap ? `${count} / ${cap} bars` : `${count} bars`
}

function stepZoomIn() {
  const current = activeVisibleBars()
  const next = zoomInBars(current)
  if (next === current) return
  zoomBars = next
  redrawChart()
}

function stepZoomOut() {
  const cap = periodCap()
  const current = activeVisibleBars()
  const next = zoomOutBars(current, cap)
  zoomBars = next >= cap ? undefined : next
  redrawChart()
}

function resetPeriodZoom() {
  zoomBars = undefined
  redrawChart()
}

zoomInBtn.onclick = stepZoomIn
zoomOutBtn.onclick = stepZoomOut

function changePeriod(nextPeriod: PeriodKey) {
  const resolved = resolvePeriodChange(nextPeriod)
  const sameMinutes = resolved.minutes === barMinutes
  currentPeriod = resolved.period
  barMinutes = resolved.minutes
  zoomBars = undefined
  barSizeSelect.value = String(barMinutes)
  pressed('period', currentPeriod)
  if (sameMinutes && redraw) redrawChart()
  else selectMarket()
}

function changeBarSize(nextMinutes: number) {
  const resolved = resolveBarSizeChange(currentPeriod, nextMinutes)
  const sameMinutes = resolved.minutes === barMinutes
  currentPeriod = resolved.period
  barMinutes = resolved.minutes
  zoomBars = undefined
  barSizeSelect.value = String(barMinutes)
  pressed('period', currentPeriod)
  if (sameMinutes && redraw) redrawChart()
  else selectMarket()
}

function choosePeriod() {
  const choices: Choice[] = chartPeriods.map(spec => [
    `${spec.key} · ${spec.name}`,
    () => changePeriod(spec.key)
  ])
  chooseSetting('Time period', currentPeriod, choices)
}

function chooseBarSize() {
  const currentLabel = findBarSizeSpec(barMinutes)?.label ?? '15m'
  const choices: Choice[] = barSizes.map(spec => [
    `${spec.label} · ${spec.name}`,
    () => changeBarSize(spec.minutes)
  ])
  chooseSetting('Bar size', currentLabel, choices)
}

function toggleStyle() {
  style = style === 'line' ? 'candles' : 'line'
  pressed('style', style)
  redrawChart()
}

function changeIndicator(value: Indicator) {
  indicator = value
  indicatorSelect.value = value
  redrawChart()
}

function redrawChart() {
  nav.dismissOptions()
  menu.close()
  if (redraw) {
    saveChart()
    redraw()
  }
  else selectMarket()
}

let savedChart = ''
function saveChart() {
  if (!standalone()) return
  const chart = JSON.stringify({
    provider: 'stock', market: symbol.value, range: currentPeriod, minutes: barMinutes,
    style, zoomBars, indicator
  })
  // The minute refresh lands here too. Only a real change is worth a write.
  if (chart === savedChart) return
  savedChart = chart
  save(chartKey, chart)
}

function goBack(): void {
  const leaving = nav.screen
  switch (nav.back()) {
    case 'home': return showHome()
    case 'holdings':
      if (mode !== 'portfolio') setMode('portfolio')
      return openHoldings(nav.offset)
    case 'favorites':
      if (mode !== 'portfolio') setMode('portfolio')
      return openFavorites(nav.offset)
    case 'overview': return setMode('overview')
    case 'movers': return setMode('movers')
    case 'options': return openMenu()
    case 'quote':
      if (leaving === 'chart') return redrawChart()
      return redraw ? redrawChart() : returnToView()
    case 'chart': return redraw ? redrawChart() : returnToView()
  }
}

function confirmExit() {
  void output.bridge?.shutDownPageContainer(1).catch(() => false)
}

const g2Voice = createG2VoiceFlows({
  getBridge: () => output.bridge,
  openMenu: (panel, choices, onBack) => menu.open(panel, choices, onBack),
  goBack,
  onSelectSymbol: ticker => {
    nav.dismissOptions()
    selected = undefined
    query.value = ''
    populateSymbols(ticker)
    setMode('market')
  },
  onAddFavorite: ticker => {
    favorites.add(ticker)
    nav.reset('home', 'favorites')
    openFavorites()
  },
  onAddHolding: entry => {
    dashboard.addHolding(entry)
    nav.reset('home', 'holdings')
    openHoldings()
  }
})

let listedPrices = 0
function pricedHoldings() { return dashboard.current.holdings.filter(holding => holding.value !== null).length }
function openHoldings(offset = 0) {
  const data = dashboard.current
  if (!data.holdings.length) return goBack()
  listedPrices = pricedHoldings()
  const measure = dashboard.statement ? 'Unrealized P&L' : 'Day change'
  const options: Choice[] = data.holdings.map(holding => {
    const pnl = (dashboard.statement ? holding.unrealized : holding.daily)?.toLocaleString('en-US', { signDisplay: 'exceptZero', maximumFractionDigits: 2 }) ?? '—'
    const value = holding.value?.toLocaleString('en-US', { maximumFractionDigits: 2 }) ?? '—'
    const tag = data.coverage ? (holding.quoteTime ? 'Est. ' : 'Rpt ') : ''
    const currency = holding.currency === 'USD' ? '$' : holding.currency + ' '
    const label = holding.symbol + '    ' + tag + currency + value + '    ' + pnl
    if (!hasUSChart(holding)) return [label + ' (no quote)', null]
    return [label, () => {
      nav.push('quote')
      openHolding({ holding })
    }]
  })
  if (voiceEnabled()) {
    options.push(['Add holding (voice)', () => { nav.push('setting'); g2Voice.startVoiceHolding() }])
  }
  menu.open({
    label: 'Holdings', title: (data.coverage ? 'Est. value / ' : 'Value / ') + measure, rows: [], wide: true
  }, options, goBack, offset)
}

function openFavorites(offset = 0) {
  if (!favorites.items.length && !voiceEnabled()) return goBack()
  const choices: Choice[] = favorites.items.map(item => [
    item.symbol,
    () => {
      nav.push('quote')
      openFavorite(item)
    }
  ])
  if (voiceEnabled()) {
    choices.push(['Add favorite (voice)', () => { nav.push('setting'); g2Voice.startVoiceFavorite() }])
  }
  menu.open({ label: 'Favorites', title: 'Tap for quote', rows: [], wide: true }, choices, goBack, offset)
}

function openHomeMenu() {
  nav.reset('home')
  showHome()
}

function showHome() {
  if (mode !== 'portfolio') setMode('portfolio')
  const options: Choice[] = []
  const data = dashboard.current
  if (data.holdings.length) options.push(['Holdings', () => { nav.push('holdings'); openHoldings() }])
  if (data.period && data.holdings.some(hasUSChart)) options.push(['Movers', () => { nav.push('movers'); setMode('movers') }])
  if (favorites.items.length || voiceEnabled()) {
    options.push(['Favorites', () => { nav.push('favorites'); openFavorites() }])
  }
  options.push(['Overview', () => { nav.push('overview'); setMode('overview') }])
  if (voiceEnabled()) {
    options.push(['Voice search', () => { nav.push('quote'); g2Voice.startVoiceSearch() }])
    options.push(['Add holding (voice)', () => { nav.push('setting'); g2Voice.startVoiceHolding() }])
  }
  options.push(['Exit…', confirmExit, true])
  menu.open(portfolioPanel(data), options, confirmExit)
}

function openMenu() {
  const options: Choice[] = []
  const barLabel = findBarSizeSpec(barMinutes)?.label ?? '15m'
  const cap = periodCap()
  const count = activeVisibleBars()
  if (!redraw) options.push(['Retry', selectMarket])
  else if (!graphical()) {
    options.push(['Show chart', () => {
      nav.dismissOptions()
      nav.push('chart')
      redrawChart()
    }])
  }
  if (graphical() && redraw) {
    if (count > minZoomBars) options.push(['Zoom in', stepZoomIn])
    if (count < cap) {
      options.push(['Zoom out', stepZoomOut])
      if (zoomBars !== undefined && count * 2 < cap) options.push([`Full ${currentPeriod}`, resetPeriodZoom])
    }
  }
  options.push(['Time period', choosePeriod], ['Bar size', chooseBarSize])
  if (graphical() && redraw) {
    options.push(['Indicator', () => {
      const choices: Choice[] = indicators.map(key => [indicatorNames[key], () => changeIndicator(key)])
      chooseSetting('Indicator', indicatorNames[indicator], choices)
    }])
    options.push([style === 'line' ? 'Show candles' : 'Show line', toggleStyle])
  } else {
    const current = currentMarket()
    if (!element('favorite').hidden) {
      options.push([favorites.has(current) ? 'Remove favorite' : 'Add favorite', () => {
        nav.dismissOptions()
        favorites.toggle(current)
        returnToView()
      }])
    }
  }
  const rows: Panel['rows'] = [['Period', `${currentPeriod} · ${barLabel}`]]
  if (graphical()) rows.push(['Bars', count < cap ? `${count} / ${cap}` : String(count)], ['Indicator', indicatorNames[indicator]])
  else rows.push(['Hold for Home', ''])
  menu.open({ label: graphical() ? 'Chart' : 'Quote', title: symbol.value, rows }, options, goBack)
}

function search(text: string) {
  query.value = text
  searchAutocomplete.hide()
  if (/^(show (my )?)?portfolio[.!]?$/i.test(text.trim())) {
    nav.reset()
    setMode('portfolio')
    return
  }
  const match = findMarket(text) ?? normalizeTicker(text)
  if (!match) {
    searchStatus.textContent = 'Enter a US stock or ETF, such as “Apple” or “SPY”.'
    return
  }
  selected = undefined
  nav.reset('home', 'quote')
  populateSymbols(match)
  setMode('market')
  window.scrollTo(0, 0)
}

const searchAutocomplete = bindStockAutocomplete(query, element('searchSuggestions'), entry => {
  search(entry.symbol)
})

let activeChartVoice: VoiceCaptureSession | undefined
const voiceSearchBtn = element<HTMLButtonElement>('voiceSearch')
const addFromChartBtn = element<HTMLButtonElement>('addFromChart')

addFromChartBtn.onclick = () => {
  const ticker = symbol.value
  const seedPrice = lastClosePrice
  nav.reset()
  setMode('portfolio')
  dashboard.prefillHolding(ticker, seedPrice)
}

voiceSearchBtn.onclick = async () => {
  if (activeChartVoice) {
    const pending = activeChartVoice
    activeChartVoice = undefined
    voiceSearchBtn.disabled = true
    voiceSearchBtn.removeAttribute('data-recording')
    searchStatus.textContent = 'Recognizing…'
    try {
      const transcript = await pending.finish()
      if (mode === 'market') search(transcript)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Check microphone access.'
      searchStatus.textContent = /cancelled/i.test(msg) ? '' : msg
    } finally {
      voiceSearchBtn.disabled = false
    }
    return
  }
  if (!voiceEnabled()) {
    nav.reset()
    setMode('portfolio')
    dashboard.promptForVoiceKey()
    return
  }
  try {
    voiceSearchBtn.disabled = true
    voiceSearchBtn.setAttribute('data-recording', 'true')
    searchStatus.textContent = 'Listening… say a US stock or ETF, then tap the mic again.'
    activeChartVoice = await startVoiceCapture({
      bridge: output.bridge,
      source: 'auto',
      onInterim: text => { searchStatus.textContent = 'Hearing: “' + text + '”' },
      onCancel: () => {
        activeChartVoice = undefined
        voiceSearchBtn.removeAttribute('data-recording')
        searchStatus.textContent = ''
      },
      onAutoFinish: async promise => {
        activeChartVoice = undefined
        voiceSearchBtn.removeAttribute('data-recording')
        try {
          const transcript = await promise
          if (mode === 'market') search(transcript)
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Voice search failed.'
          if (!/cancelled/i.test(msg)) searchStatus.textContent = msg
        }
      }
    })
  } catch (err) {
    activeChartVoice = undefined
    voiceSearchBtn.removeAttribute('data-recording')
    const msg = err instanceof Error ? err.message : 'Check microphone access.'
    searchStatus.textContent = /cancelled/i.test(msg) ? '' : msg
  } finally {
    voiceSearchBtn.disabled = false
  }
}

const overview = marketOverview(element('indices'), frame => render(frame, ''), ticker => {
  if (nav.screen === 'overview') nav.push('quote')
  selected = undefined
  populateSymbols(ticker)
  setMode('market')
}, choices => {
  if (nav.screen === 'overview') {
    menu.open({ label: 'Overview', title: 'Close / Daily change', rows: [], wide: true }, choices, goBack, nav.offset)
  }
})
function openHolding(selection: Selection) {
  selected = selection
  query.value = ''
  populateSymbols(chartSymbol(selection.holding.symbol))
  setMode('market')
  window.scrollTo(0, 0)
}
const dashboard = portfolio((frame, status, stats) => {
  // A late portfolio quote callback must never replace a quote or chart the user opened.
  if (mode === 'market' || nav.screen === 'quote' || nav.screen === 'chart') return
  portfolioFrame = frame
  render(element('display').hidden ? undefined : frame(), status, false, stats)
}, selection => {
  nav.reset('home', 'holdings', 'quote')
  openHolding(selection)
}, openHomeMenu, {
  getBridge: () => output.bridge,
  onVoiceStateChange: () => {
    if (nav.screen === 'home' && menu.active) showHome()
  }
})
const movers = moversView(element('moverList'), frame => render(frame, ''), holding => {
  if (nav.screen === 'movers') nav.push('quote')
  openHolding({ holding, fromMovers: true })
}, (title, choices) => {
  if (nav.screen === 'movers') {
    menu.open({ label: 'Movers', title, rows: [], wide: true }, choices, goBack, nav.offset)
  }
}, (title, detail) => {
  if (nav.screen === 'movers') render(message(title, detail), '')
})
element('showMovers').onclick = () => { nav.reset('home', 'movers'); setMode('movers') }
element('backPortfolio').onclick = () => { nav.reset(); setMode('portfolio') }
element('lookup').onsubmit = event => {
  event.preventDefault()
  search(query.value)
  query.blur()
}

function render(frame: HTMLCanvasElement | undefined, status: string, marketChart = false, native?: MenuPage) {
  if (!marketChart) {
    expandChart(false)
    phoneChart?.remove()
    phoneChart = undefined
  }
  element('native').hidden = true
  screen.hidden = false
  latestBar.hidden = true
  if (frame) preview(screen, frame)
  if (element('status').textContent !== status) element('status').textContent = status
  lastFrame = native ?? frame
  if (mode === 'portfolio') {
    // Home can be reached from the phone while a quote is still on the glasses, so always draw it.
    if (nav.screen === 'home') showHome()
    // A redrawn list puts the highlight back on its first row, and the next tap would open
    // the wrong holding. Prices update when the list is reopened, except for rows that had none.
    if (nav.screen === 'holdings' && menu.active && pricedHoldings() > listedPrices) openHoldings(nav.offset)
    return
  }
  if (lastFrame && !menu.active) showOnGlasses(lastFrame)
}

function showBar(bar: Candle) {
  const fields = ['open', 'high', 'low', 'close'] as const
  const precision = bar.close >= 10 ? 2 : bar.close >= 1 ? 4 : 5
  latestBar.replaceChildren(...fields.map(key => {
    const cell = document.createElement('div')
    const title = document.createElement('dt')
    const value = document.createElement('dd')
    title.textContent = key
    value.textContent = bar[key].toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision })
    if (key === 'close' && bar.close !== bar.open) value.className = bar.close > bar.open ? 'gain' : 'loss'
    cell.append(title, value)
    return cell
  }))
  latestBar.hidden = false
}

function cancelMarket() {
  activeChartVoice?.cancel()
  stopQuotes()
  lastClosePrice = undefined
  element('liveQuote').hidden = true
  clearTimeout(refresh)
  request?.abort()
}

function selectMarket(refreshOnly = false) {
  if (!refreshOnly) {
    nav.dismissOptions()
    menu.close()
  }
  showAlerts(false)
  // Coming back to the phone refreshes the bars behind the view that is already up.
  const keep = refreshOnly && !!redraw
  if (!keep) redraw = history = undefined
  cancelMarket()
  searchStatus.textContent = ''
  const holding = selected?.holding
  element('swipeHint').textContent = 'Next or previous quote'
  element('tapHint').textContent = 'Options · Hold for Home'
  const market = symbol.value
  favorites.render()
  bell.hidden = false
  alerts.setSymbol(market)
  if (standalone()) lastSymbol = market
  const barSpec = findBarSizeSpec(barMinutes) ?? barSizes[2]
  const period = barSpec.minutes
  const label = barSpec.label
  const title = `${market}  ${currentPeriod} · ${label}`
  element('heading').textContent = market
  barSizeSelect.value = String(period)
  pressed('period', currentPeriod)
  pressed('style', style)
  if (!keep) syncZoomControls(0)
  const tradingViewExchange = holding?.exchange ? {
    NASDAQ: 'NASDAQ', 'NASDAQ.NMS': 'NASDAQ', NYSE: 'NYSE',
    ARCA: 'AMEX', NYSEARCA: 'AMEX', AMEX: 'AMEX', BATS: 'BATS'
  }[holding.exchange] : undefined
  const pair = tradingViewExchange ? tradingViewExchange + ':' + market : market
  openChart.href = 'https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(pair) + '&interval=' + barSpec.tradingView
  error.textContent = ''
  // Fast responses can go straight to the quote without a loading-page rebuild.
  const loading = message(title, graphical() ? 'Loading chart…' : 'Loading quote…')
  if (!keep) lastFrame = loading
  const loadingTimer = window.setTimeout(() => {
    if (!controller.signal.aborted && lastFrame === loading) render(loading, '')
  }, 120)
  const controller = new AbortController()
  request = controller
  let latest: Price | undefined
  const banner = element('liveQuote')
  function displayQuote() {
    if (graphical() || !enabled()) return
    if (!fresh(latest)) {
      if (history && lastFrame !== history) {
        lastFrame = history
        if (!menu.active) showOnGlasses(history)
      }
      return
    }
    const price = latest.last
    const previous = latest.previous
    const change = previous ? ((price / previous - 1) * 100).toFixed(2) + '%' : '—'
    const stamp = new Date(latest.time).toISOString().slice(11, 19)
    const text = '$' + price.toFixed(price < 1 ? 5 : 2)
    banner.textContent = 'Finnhub · ' + text + ' · ' + change + ' today · ' + stamp + ' UTC'
    const pnl = (base: number) => (holding!.quantity * (price - base)).toLocaleString('en-US', { signDisplay: 'exceptZero', maximumFractionDigits: 2 })
    const rows: Panel['rows'] = [['Previous close', previous?.toFixed(2) ?? '—'], ['Day change', change]]
    if (holding) {
      rows.push(['Est. day P&L', previous ? pnl(previous) : '—'], ['Est. unrealized', holding.average != null ? pnl(holding.average) : '—'],
        ['Shares', String(holding.quantity)], ['Est. value', (holding.quantity * price).toFixed(2)])
    }
    lastFrame = { items: [], panel: { label: market + ' · Finnhub', title: text + '    ' + stamp + ' UTC', rows,
      footer: holding ? 'Est. from report quantities · Tap for options' : 'Tap for options' } }
    if (!menu.active) showOnGlasses(lastFrame)
  }
  if (enabled()) {
    banner.hidden = false
    watch([market], (prices, status) => {
      latest = prices.get(market)
      banner.textContent = !fresh(latest) ? status + ' · No recent quote. Chart uses historical bars.' :
        'Finnhub · $' + latest.last + ' · ' + new Date(latest.time).toLocaleTimeString()
      displayQuote()
    })
  }
  async function load() {
    const timeout = window.setTimeout(() => controller.abort('timeout'), 15000)
    try {
      const result = await recentHistory(market, period, controller.signal)
      if (controller.signal.aborted) return
      const { bars } = result
      loadedHistoryCount = bars.length
      saveChart()
      error.textContent = ''
      const last = bars[bars.length - 1]
      lastClosePrice = last.close
      const status = 'Fintable · Historical bars · May be delayed'
      const waiting = !redraw
      redraw = () => {
        const count = activeVisibleBars(bars.length)
        const cap = periodCap(bars.length)
        syncZoomControls(bars.length)
        const headerPeriod = count < cap ? `${currentPeriod} · ${label} (${count}b)` : `${currentPeriod} · ${label}`
        if (graphical()) {
          render(cachedChartFrame({
            bars, market, period: headerPeriod, minutes: period, style, count,
            currency: holding?.currency, indicator
          }), status, true)
        } else {
          const { price, percent, precision } = quote(bars, holding?.currency, period)
          const study = indicatorData(bars, indicator, count, precision).label
          const time = new Date(last.time * 1000).toISOString().slice(5, 16).replace('T', ' ')
          const rows: Panel['rows'] = [
            ['High', last.high.toFixed(precision)], ['Low', last.low.toFixed(precision)],
            ['Open', last.open.toFixed(precision)]
          ]
          if (study) rows.push(['Indicator', study])
          history = { items: [], panel: {
            label: `${market}  ${currentPeriod} · ${label}`, title: price + '    ' + percent, rows,
            footer: time + ' UTC · Historical · Tap for options'
          } }
          render(undefined, status, true, history)
          displayQuote()
        }
        showPhoneChart(bars, count)
        showBar(last)
      }
      redraw()
      // Options opened during loading offered only "Retry".
      if (waiting && nav.screen === 'options' && menu.active) openMenu()
    } catch (failure) {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return
      // A TypeError is the browser's own "Failed to fetch".
      error.textContent = failure instanceof Error && !(failure instanceof TypeError) && !controller.signal.aborted
        ? failure.message : 'Check your connection and try again.'
      // One failed refresh is no reason to take a good chart away.
      if (redraw) return
      history = message(title, 'Data unavailable · tap for options')
      render(history, 'Fintable unavailable')
      displayQuote()
    } finally {
      clearTimeout(loadingTimer)
      clearTimeout(timeout)
      if (controller === request && mode === 'market' && !document.hidden) {
        refresh = window.setTimeout(controller.signal.aborted ? () => selectMarket(true) : load, 60_000)
      }
    }
  }
  function showPhoneChart(bars: Candle[], count: number) {
    screen.hidden = true
    element('native').hidden = false
    const { price, percent, change } = quote(bars, holding?.currency, period)
    element('lastPrice').textContent = price
    element('fullSymbol').textContent = market
    element('change').textContent = `${percent} in ${label} · ${currentPeriod}`
    element('change').className = change < 0 ? 'loss' : change > 0 ? 'gain' : ''
    const key = JSON.stringify([market, period, style, count, indicator, bars.length, bars[0].time, bars.at(-1)])
    if (phoneChart && key === phoneChartKey) return // Keep the user's pan and zoom.
    phoneChart?.remove()
    phoneChart = plot(element('plot'), bars, label, style, false, count, indicator, period)
    phoneChartKey = key
  }
  void load()
}

function setMode(value: string) {
  if (value === 'movers' && !dashboard.statement) value = 'portfolio'
  g2Voice.stop() // No screen may leave the microphone on behind it.
  nav.dismissOptions()
  menu.close()
  showAlerts(false)
  element('favorite').hidden = true
  addFromChartBtn.hidden = value !== 'market'
  bell.hidden = true
  dashboard.stop()
  overview.stop()
  movers.stop(value === 'movers' || (value === 'market' && !!selected?.fromMovers))
  if (value === 'portfolio') selected = undefined
  mode = value
  cancelMarket()
  error.textContent = ''
  for (const id of ['portfolio', 'market', 'image', 'overview', 'movers']) element(id).hidden = id !== mode
  element('heading').textContent = mode === 'portfolio' ? 'Portfolio' : mode === 'image' ? 'Snapshot' : 'TradingView'
  previewToggle.hidden = mode !== 'portfolio'
  element('display').hidden = mode === 'overview' || mode === 'movers' || (mode === 'portfolio' && previewToggle.getAttribute('aria-expanded') !== 'true')
  element('chartTools').hidden = mode !== 'market'
  element('search').hidden = mode !== 'market'
  element('gestures').hidden = mode !== 'market' && mode !== 'portfolio'
  openChart.hidden = mode === 'portfolio' || mode === 'overview' || mode === 'movers'
  const current = mode === 'movers' ? 'portfolio' : mode
  for (const button of element('mode').querySelectorAll('button')) {
    button.setAttribute('aria-current', String(button.value === current))
  }
  if (mode === 'portfolio') {
    element('swipeHint').textContent = 'Review holdings'
    element('tapHint').textContent = 'Menu or holding quote'
    dashboard.start()
  } else if (mode === 'movers') {
    element('heading').textContent = 'Portfolio movers'
    movers.start(dashboard.statement!)
    window.scrollTo(0, 0)
  } else if (mode === 'overview') {
    element('heading').textContent = 'Market overview'
    overview.start(dashboard.current.holdings)
  } else if (mode === 'market') selectMarket()
  else if (mode === 'image') {
    render(savedSnapshot ?? message('TradingView snapshot', 'Choose a saved chart image'), 'Static image')
  }
}

element('mode').querySelectorAll('button').forEach(button => {
  button.onclick = () => {
    if (mode !== button.value) {
      if (button.value === 'market') resumeMarket()
      else {
        if (button.value === 'overview') nav.reset('home', 'overview')
        else if (button.value === 'image') nav.reset('home', 'snapshot')
        else nav.reset()
        setMode(button.value)
      }
    }
    window.scrollTo(0, 0)
  }
})
symbol.onchange = () => {
  nav.reset('home', 'quote')
  query.value = ''
  selected = undefined
  selectMarket()
}
for (const group of ['period', 'style']) {
  element(group).querySelectorAll('button').forEach(button => {
    button.onclick = () => {
      if (group === 'style') {
        if (button.value !== style) toggleStyle()
        return
      }
      changePeriod(button.value as PeriodKey)
    }
  })
}

async function snapshot(image: Blob | string) {
  error.textContent = ''
  try {
    const source = await decode(image)
    savedSnapshot = snapshotFrame(source, 'SNAPSHOT   /   STATIC IMAGE')
    if (mode === 'image') render(savedSnapshot, 'Static image')
  } catch {
    error.textContent = 'Could not read this snapshot. Choose a PNG, JPEG, or WebP image.'
  }
}

element('pick').onclick = async () => {
  if (!output.bridge) return file.click()
  try {
    const asset = await output.bridge.pickImageFromAlbum()
    if (asset) {
      try {
        await snapshot(albumSnapshotDataUrl(asset))
      } catch (caught) {
        error.textContent = caught instanceof Error ? caught.message : 'Could not read this snapshot. Choose a PNG, JPEG, or WebP image.'
      }
    }
  } catch {
    error.textContent = 'Could not open the photo library. Check photo access.'
  }
}
file.onchange = () => {
  const chosen = file.files?.[0]
  if (chosen) void snapshot(chosen)
  file.value = ''
}

function restoreMarket() {
  try {
    const saved = JSON.parse(load(chartKey) || 'null')
    if (saved?.provider === 'stock' && typeof saved.market === 'string' && /^[A-Z][A-Z0-9.-]{0,11}$/.test(saved.market)) {
      const minutes = saved.minutes ?? [1, 5, 15, 60, undefined, 1440][saved.interval]
      if (!intervals.includes(minutes)) return
      const savedRange = typeof saved.range === 'string' ? findPeriodSpec(saved.range)?.key : undefined
      const resolved = savedRange
        ? resolveBarSizeChange(savedRange, minutes)
        : resolveBarSizeChange('5D', minutes)
      currentPeriod = resolved.period
      barMinutes = resolved.minutes
      barSizeSelect.value = String(barMinutes)
      lastSymbol = saved.market
      style = saved.style === 'line' ? 'line' : 'candles'
      if (typeof saved.zoomBars === 'number' && Number.isFinite(saved.zoomBars) && saved.zoomBars >= minZoomBars) {
        zoomBars = Math.round(saved.zoomBars)
      }
      if (indicators.includes(saved.indicator)) {
        indicator = saved.indicator
        indicatorSelect.value = indicator
      }
      populateSymbols(saved.market)
    }
  } catch {}
}
restoreMarket()
setMode('portfolio')
openHomeMenu()
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    g2Voice.interrupt()
    if (mode === 'market') cancelMarket()
    dashboard.pause()
    overview.pause()
    movers.pause()
    return
  }
  // A foreground refresh must not replace the list, chart or menu being viewed.
  if (mode === 'market') selectMarket(true)
  if (mode === 'portfolio') dashboard.start()
  if (mode === 'overview') overview.start(dashboard.current.holdings)
  if (mode === 'movers' && dashboard.statement) movers.start(dashboard.statement)
})
