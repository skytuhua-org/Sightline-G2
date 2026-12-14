import './style.css'
import { enabled, fresh, stopQuotes, watch, type Price } from './live.ts'
import './favorites.css'
import './alerts.css'
import { mountAlerts, type PriceAlert } from './alerts.ts'
import { createFavorites, type Favorite } from './favorites.ts'
import { indicatorData, indicators, type Indicator } from './indicators.ts'
import { holdingBasis } from './basis.ts'
import { intervals, labels, markets, loadMarket, type Candle, type Provider } from './market.ts'
import { chartSymbol, hasUSChart } from './statement.ts'
import { portfolio, type Selection } from './portfolio.ts'
import stocks from '../ibkr-symbols.json'
import { chartFrame, decode, message, snapshotFrame, plot, preview, quote } from './display.ts'
import { glasses } from './glasses.ts'
import { glassMenu, portfolioPanel, type Choice, type MenuPage, type Panel } from './menu.ts'
import { marketOverview } from './overview.ts'
import { moversView } from './movers.ts'
import { findMarket } from './search.ts'

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const symbol = element<HTMLSelectElement>('symbol')
const zoomSelect = element<HTMLSelectElement>('zoom')
const zoomLevels = [
  [6, '6 bars · Ultra close'],
  [12, '12 bars · Close'],
  [24, '24 bars · Default'],
  [36, '36 bars · Wide'],
  [48, '48 bars · Full']
] as const
for (const [count, label] of zoomLevels) zoomSelect.add(new Option(label, String(count)))
zoomSelect.value = '24'
zoomSelect.onchange = () => changeZoom(Number(zoomSelect.value))
const indicatorSelect = element<HTMLSelectElement>('indicator')
const basisToggle = element<HTMLInputElement>('basis')
basisToggle.onchange = redrawChart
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
const expand = element('expand')
function expandChart(expanded: boolean) {
  document.body.classList.toggle('expanded', expanded)
  expand.setAttribute('aria-pressed', String(expanded))
  expand.setAttribute('aria-label', expanded ? 'Exit full screen' : 'Expand chart')
}
expand.onclick = () => expandChart(!document.body.classList.contains('expanded'))
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') expandChart(false)
})

previewToggle.onclick = () => {
  const panel = element('display')
  panel.hidden = !panel.hidden
  previewToggle.setAttribute('aria-expanded', String(!panel.hidden))
  previewToggle.textContent = panel.hidden ? 'G2 preview' : 'Hide preview'
}

let mode = 'market'
let provider: Provider = 'stock'
let selected: Selection | undefined
let fromOverview = false
// Preserve the originating glasses list when a quote opens from Home.
let quoteParent: (() => void) | undefined
let interval = 2
let style = 'candles'
let request: AbortController | undefined
let refresh: number
let savedSnapshot: HTMLCanvasElement | undefined
let visibleBars = 24
let lastMarket: Provider = 'stock'
const lastSymbols: Partial<Record<Provider, string>> = {}
let redraw: (() => void) | undefined
type GlassView = HTMLCanvasElement | MenuPage
let lastFrame: GlassView | undefined
let graphical = false
let glassesFrame: HTMLCanvasElement | undefined
let glassesList: MenuPage | undefined
let noticeTimer: number | undefined
const notifications: PriceAlert[] = []
const menu = glassMenu(showListOnGlasses)
const favorites = createFavorites()
function currentMarket(): Favorite {
  return { provider, symbol: symbol.value }
}

function openFavorite(item: Favorite, back: () => void = openFavorites) {
  selected = undefined
  fromOverview = false
  query.value = ''
  provider = item.provider
  populateSymbols(item.symbol)
  setMode('market')
  quoteParent = back
  window.scrollTo(0, 0)
}

favorites.mount(element('favorites'), element('favorite'),
  () => mode === 'market' ? currentMarket() : undefined,
  openFavorite)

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

function dismissAlert() {
  clearTimeout(noticeTimer)
  noticeTimer = undefined
  if (notifications.length) return showNextAlert()
  element('notice').textContent = ''
  if (glassesList) output.showList(glassesList)
  else if (glassesFrame) output.show(glassesFrame)
}

function showNextAlert() {
  const alert = notifications.shift()!
  const title = alert.symbol + ' reached $' + alert.price
  const detail = (alert.direction === 'above' ? 'At or above $' : 'At or below $') + alert.target
  element('notice').textContent = title + ' · ' + detail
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
  const list = provider === 'kraken' ? markets : [...stocks]
  if (preferred && !list.includes(preferred)) list.unshift(preferred)
  symbol.replaceChildren(...list.map(name => new Option(provider === 'kraken' ? name + ' / USD' : name, name)))
  if (preferred) symbol.value = preferred
  pressed('providers', provider)
}
populateSymbols()
labels.forEach((label, index) => {
  const button = document.createElement('button')
  button.value = String(index)
  button.textContent = label
  element('interval').append(button)
})

function pressed(id: string, value: string) {
  for (const button of element(id).querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.value === value))
  }
}

const output = glasses((status, ready) => {
  device.textContent = status
  device.classList.toggle('ready', ready)
}, action => {
  if (action === 'cancel') return
  if (noticeTimer !== undefined) {
    if (action === 'tap' || action === 'back' || typeof action === 'object') dismissAlert()
    return
  }
  if (action === 'hold') {
    if (!menu.hasBackAction(exitHome)) openHomeMenu()
    return
  }
  if (action === 'release') return
  if (typeof action === 'object') {
    if (menu.active) menu.select(action.select)
    return
  }
  if (action === 'back') {
    if (menu.active) return menu.back()
    if (mode === 'market' && graphical) {
      graphical = false
      return redrawChart()
    }
    if (mode === 'market' && quoteParent) return quoteParent()
    if (mode === 'movers') return openHomeMenu()
    if (mode === 'market' && fromOverview) return setMode('overview')
    if (mode === 'market' && selected) return setMode(selected.fromMovers ? 'movers' : 'portfolio')
    if (mode === 'portfolio' && !dashboard.overview) return dashboard.reset()
    return openHomeMenu()
  }
  if (menu.active) return menu.navigate(action)
  if (mode === 'image' && action === 'tap') return openHomeMenu()
  if (mode === 'overview') return overview.gesture(action)
  if (mode === 'movers') return movers.gesture(action)
  if (mode !== 'market' && mode !== 'portfolio') return
  query.value = ''
  if (action === 'tap' && mode === 'portfolio' && dashboard.overview) return openHomeMenu()
  if (action === 'tap' && mode === 'market') return openMenu()
  if (mode === 'portfolio') return dashboard.gesture(action)
  if (action === 'tap') return
  // Keep the list's order, even after the phone has switched to chart mode.
  if (fromOverview) return overview.nextQuote(action)
  if (selected?.fromMovers) return movers.nextQuote(action)
  if (selected) {
    const holdings = dashboard.statement?.holdings.filter(hasUSChart) ?? []
    if (holdings.length < 2) return
    const symbol = selected.holding.symbol
    const index = holdings.findIndex(row => row.symbol === symbol)
    const holding = holdings[(index + action + holdings.length) % holdings.length]
    const parent = quoteParent
    openHolding({ holding })
    quoteParent = parent
    return
  }
  if (quoteParent) {
    const next = favorites.next(currentMarket(), action)
    if (!next) return openHomeMenu()
    if (next.symbol !== symbol.value || next.provider !== provider) {
      openFavorite(next, quoteParent)
    }
    return
  }
  graphical = false
  symbol.selectedIndex = (symbol.selectedIndex + action + symbol.length) % symbol.length
  selectMarket()
})

function returnToView() {
  if (lastFrame) showOnGlasses(lastFrame)
}

function resumeMarket() {
  selected = undefined
  fromOverview = false
  provider = lastMarket
  populateSymbols(lastSymbols[provider])
  setMode('market')
}

function chooseSetting(label: string, value: string, choices: Choice[]) {
  menu.open({ label, title: value, rows: [[symbol.value, ''], ['Double tap to go back', '']] }, choices, openMenu)
}

function chooseInterval() {
  const periods: Choice[] = []
  const names = ['1 minute', '5 minutes', '15 minutes', '1 hour', '4 hours', '1 day']
  labels.forEach((_, index) => {
    if (provider === 'stock' && intervals[index] === 240) return
    periods.push([names[index], () => { interval = index; selectMarket() }])
  })
  chooseSetting('Interval', labels[interval], periods)
}

function toggleStyle() {
  style = style === 'line' ? 'candles' : 'line'
  pressed('style', style)
  redrawChart()
}

function changeZoom(count: number) {
  visibleBars = count
  zoomSelect.value = String(count)
  redrawChart()
}

function chooseZoom() {
  const choices: Choice[] = zoomLevels.map(([count]) => [count + ' bars', () => changeZoom(count)])
  chooseSetting('Zoom', visibleBars + ' bars', choices)
}

function changeIndicator(value: Indicator) {
  indicator = value
  indicatorSelect.value = value
  redrawChart()
}

function redrawChart() {
  menu.close()
  if (redraw) {
    saveChart()
    redraw()
  }
  else selectMarket()
}

function saveChart() {
  if (selected || fromOverview) return
  try {
    localStorage.setItem('lastChart', JSON.stringify({ provider, market: symbol.value, interval, style, visibleBars, indicator }))
  } catch {}
}

async function exitHome() {
  // Only Home closes the glasses view. Keep navigation usable if the host declines.
  const closed = await output.bridge?.shutDownPageContainer(0).catch(() => false)
  if (!closed && !menu.active) openHomeMenu()
}

function openHoldings(back: () => void = openHomeMenu, offset = 0) {
  const data = dashboard.current
  if (!data?.holdings.length) {
    setMode('portfolio')
    dashboard.openHoldings()
    return
  }
  const options: Choice[] = data.holdings.map(holding => {
    const pnl = holding.unrealized?.toLocaleString('en-US', { signDisplay: 'exceptZero', maximumFractionDigits: 2 }) ?? '—'
    const value = holding.value?.toLocaleString('en-US', { maximumFractionDigits: 2 }) ?? '—'
    const tag = data.coverage ? (holding.quoteTime ? 'Est. ' : 'Rpt ') : ''
    const currency = holding.currency === 'USD' ? '$' : holding.currency + ' '
    const label = holding.symbol + '    ' + tag + currency + value + '    ' + pnl
    if (!hasUSChart(holding)) return [label + ' (no quote)', null]
    return [label, () => {
      const page = menu.offset
      openHolding({ holding })
      quoteParent = () => {
        setMode('portfolio')
        openHoldings(back, page)
      }
    }]
  })
  menu.open({
    label: 'Holdings', title: data.coverage ? 'Est. value / Unrealized P&L' : 'Value / Unrealized P&L', rows: [], wide: true
  }, options, back, offset)
}

function openFavorites(offset = 0) {
  if (!favorites.items.length) return openHomeMenu()
  menu.open({ label: 'Favorites', title: 'Tap for quote', rows: [], wide: true },
    favorites.items.map(item => [
      item.symbol + (item.provider === 'kraken' ? '/USD' : ''),
      () => {
        const page = menu.offset
        openFavorite(item, () => openFavorites(page))
      }
    ]), openHomeMenu, offset)
}

function openHomeMenu() {
  if (enabled() && mode !== 'portfolio') {
    setMode('portfolio')
    menu.close()
    dashboard.reset()
  }
  const options: Choice[] = []
  const data = dashboard.current
  if (data) {
    options.push(['Portfolio', () => {
      dashboard.reset()
      setMode('portfolio')
    }])
    if (data.holdings.length) options.push(['Holdings', openHoldings])
    if (data.holdings.some(hasUSChart)) options.push(['Movers', () => setMode('movers')])
  }
  if (favorites.items.length) options.push(['Favorites', openFavorites])
  options.push(['Overview', () => setMode('overview')], ['Quotes & charts', resumeMarket])
  menu.open(portfolioPanel(data), options, exitHome)
}

function openMenu() {
  const options: Choice[] = []
  if (!redraw) options.push(['Retry', selectMarket])
  else if (!graphical) {
    options.push(['Show chart', () => {
      graphical = true
      redrawChart()
    }])
  }
  options.push(['Interval', chooseInterval])
  if (graphical && redraw) {
    options.push(['Zoom', chooseZoom])
    options.push(['Indicator', () => {
      const choices: Choice[] = indicators.map(key => [indicatorNames[key], () => changeIndicator(key)])
      chooseSetting('Indicator', indicatorNames[indicator], choices)
    }])
    options.push([style === 'line' ? 'Show candles' : 'Show line', toggleStyle])
    if (holdingBasis(selected?.holding, provider) !== undefined) {
      options.push([basisToggle.checked ? 'Hide average cost' : 'Show average cost', () => basisToggle.click()])
    }
  } else {
    const current = currentMarket()
    if (!element('favorite').hidden) {
      options.push([favorites.has(current) ? 'Remove favorite' : 'Add favorite', () => {
        favorites.toggle(current)
        returnToView()
      }])
    }
    const other = provider === 'stock' ? 'kraken' : 'stock'
    const button = element('providers').querySelector<HTMLButtonElement>('[value="' + other + '"]')!
    if (!button.disabled) options.push([other === 'stock' ? 'Switch to stocks' : 'Switch to crypto', () => button.click()])
  }
  const rows: Panel['rows'] = [['Interval', labels[interval]]]
  if (graphical) rows.push(['Zoom', visibleBars + ' bars'], ['Indicator', indicatorNames[indicator]])
  else rows.push(['Hold for Home', ''])
  menu.open({ label: graphical ? 'Chart' : 'Quote', title: symbol.value, rows }, options, returnToView)
}

function search(text: string) {
  query.value = text
  if (/^(show (my )?)?portfolio[.!]?$/i.test(text.trim())) {
    setMode('portfolio')
    return
  }
  const ticker = text.trim().toUpperCase()
  const match = findMarket(text) ?? (/^[A-Z][A-Z0-9.-]{0,5}$/.test(ticker) ? { symbol: ticker, stock: true } : undefined)
  if (!match) {
    searchStatus.textContent = 'Choose one listed market. Try “Apple”, “S P Y” or “Bitcoin”.'
    return
  }
  selected = undefined
  fromOverview = false
  provider = match.stock ? 'stock' : 'kraken'
  populateSymbols(match.symbol)
  setMode('market')
  window.scrollTo(0, 0)
}

function leaveOverview() { openHomeMenu() }
const overview = marketOverview(element('indices'), frame => render(frame, ''), ticker => {
  fromOverview = true
  selected = undefined
  provider = 'stock'
  populateSymbols(ticker)
  setMode('market')
}, choices => {
  if (mode === 'overview' && (!menu.active || menu.hasBackAction(leaveOverview))) {
    menu.open({ label: 'Overview', title: 'Close / Daily change', rows: [], wide: true }, choices, leaveOverview)
  }
})
function openHolding(selection: Selection) {
  fromOverview = false
  selected = selection
  provider = 'stock'
  query.value = ''
  populateSymbols(chartSymbol(selection.holding.symbol))
  setMode('market')
  window.scrollTo(0, 0)
}
const dashboard = portfolio((frame, status, stats) => {
  if (stats && !dashboard.overview && !menu.active) {
    openHoldings(dashboard.reset)
  }
  render(frame, status, false, stats)
}, openHolding, openHomeMenu)
const movers = moversView(element('moverList'), frame => render(frame, ''), holding => {
  openHolding({ holding, fromMovers: true })
}, (title, choices) => {
  if (mode === 'movers' && !menu.active) {
    menu.open({ label: 'Movers', title, rows: [], wide: true }, choices, openHomeMenu)
  }
})
element('showMovers').onclick = () => setMode('movers')
element('backPortfolio').onclick = () => setMode('portfolio')
element('lookup').onsubmit = event => {
  event.preventDefault()
  search(query.value)
  query.blur()
}

function render(frame: HTMLCanvasElement | undefined, status: string, marketChart = false, native?: MenuPage) {
  if (!marketChart) expandChart(false)
  phoneChart?.remove()
  phoneChart = undefined
  element('native').hidden = true
  screen.hidden = false
  latestBar.hidden = true
  if (frame) preview(screen, frame)
  element('status').textContent = status
  lastFrame = native ?? frame
  if (lastFrame && !menu.active) showOnGlasses(lastFrame)
  else if (mode === 'portfolio' && menu.hasBackAction(exitHome)) openHomeMenu()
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
  stopQuotes()
  element('liveQuote').hidden = true
  clearTimeout(refresh)
  request?.abort()
}

function selectMarket() {
  menu.close()
  showAlerts(false)
  redraw = undefined
  cancelMarket()
  searchStatus.textContent = ''
  const stock = provider === 'stock'
  const holding = selected?.holding
  element('basisToggle').hidden = holdingBasis(holding, provider) === undefined
  if (stock && intervals[interval] === 240) interval = 3
  element('interval').querySelectorAll('button')[4].hidden = stock
  element('swipeHint').textContent = 'Next or previous quote'
  element('tapHint').textContent = 'Options · Hold for Home'
  element('providers').querySelector<HTMLButtonElement>('[value="stock"]')!.disabled = !!holding && !hasUSChart(holding)
  const market = symbol.value
  favorites.render()
  bell.hidden = false
  alerts.setSymbol(provider, market)
  if (!selected && !fromOverview) {
    lastMarket = provider
    lastSymbols[provider] = market
  }
  const period = intervals[interval]
  const label = labels[interval]
  const ticker = provider === 'kraken' ? market + '/USD' : market
  const title = ticker + '  ' + label
  element('heading').textContent = ticker
  pressed('interval', String(interval))
  pressed('style', style)
  const exchange = ['SPY', 'IWM'].includes(market) ? 'AMEX' : holding?.exchange || (stocks.includes(market) ? 'NASDAQ' : '')
  const pair = provider === 'kraken' ? 'KRAKEN:' + market + 'USD' :
    exchange && exchange !== 'US' ? exchange + ':' + market : market
  openChart.href = 'https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(pair) + '&interval=' + (period === 1440 ? 'D' : period)
  error.textContent = ''
  const sourceName = stock ? 'Fintable' : 'Kraken'
  const cadence = stock ? 60 : 15
  // Fast responses can go straight to the quote without a loading-page rebuild.
  const loading = message(title, graphical ? 'Loading chart…' : 'Loading quote…')
  lastFrame = loading
  const loadingTimer = window.setTimeout(() => {
    if (!controller.signal.aborted && lastFrame === loading) render(loading, '')
  }, 120)
  const controller = new AbortController()
  request = controller
  let history: GlassView | undefined
  let latest: Price | undefined
  const banner = element('liveQuote')
  function displayQuote() {
    if (graphical || !stock || !enabled()) return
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
    lastFrame = { items: [], panel: { label: ticker + ' · Finnhub', title: text + '    ' + stamp + ' UTC', rows,
      footer: holding ? 'Est. from report quantities · Tap for options' : 'Tap for options' } }
    if (!menu.active) showOnGlasses(lastFrame)
  }
  if (stock && enabled()) {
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
      const result = await loadMarket(provider, market, period, controller.signal)
      if (controller.signal.aborted) return
      const { bars } = result
      const average = holdingBasis(holding, provider)
      element('basisToggle').hidden = average === undefined
      saveChart()
      error.textContent = ''
      const last = bars[bars.length - 1]
      const status = stock ? 'Fintable · Historical bars · May be delayed' : ''
      redraw = () => {
        const basis = basisToggle.checked ? average : undefined
        if (graphical) {
          render(chartFrame(bars, ticker, label, style, visibleBars, holding?.currency, indicator, basis), status, true)
        } else {
          const { price, percent, precision } = quote(bars, holding?.currency)
          const study = indicatorData(bars, indicator, visibleBars, precision).label
          const time = new Date(last.time * 1000).toISOString().slice(5, 16).replace('T', ' ')
          const rows: Panel['rows'] = [
            ['High', last.high.toFixed(precision)], ['Low', last.low.toFixed(precision)],
            ['Open', last.open.toFixed(precision)]
          ]
          if (basis !== undefined) rows.push(['Average cost', basis.toFixed(precision)])
          if (study) rows.push(['Indicator', study])
          history = { items: [], panel: {
            label: ticker + '  ' + label, title: price + '    ' + percent, rows,
            footer: time + (stock ? ' UTC · Historical · Tap for options' : ' UTC · Tap for options')
          } }
          render(undefined, status, true, history)
          displayQuote()
        }
        showPhoneChart(bars, basis)
        showBar(last)
      }
      redraw()
    } catch (failure) {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return
      redraw = undefined
      error.textContent = failure instanceof Error && !controller.signal.aborted
        ? failure.message : 'Check your connection and try again.'
      history = message(title, 'Data unavailable · tap for options')
      render(history, sourceName + ' unavailable')
      displayQuote()
    } finally {
      clearTimeout(loadingTimer)
      clearTimeout(timeout)
      if (controller === request && mode === 'market') {
        refresh = window.setTimeout(controller.signal.aborted ? selectMarket : load, cadence * 1000)
      }
    }
  }
  function showPhoneChart(bars: Candle[], basis?: number) {
    screen.hidden = true
    element('native').hidden = false
    const { price, percent, change } = quote(bars, holding?.currency)
    element('lastPrice').textContent = price
    element('fullSymbol').textContent = ticker
    element('change').textContent = percent + ' in ' + label
    element('change').className = change < 0 ? 'loss' : change > 0 ? 'gain' : ''
    phoneChart = plot(element('plot'), bars, label, style, false, 32, indicator, basis)
  }
  void load()
}

function setMode(value: string) {
  if (value === 'movers' && !dashboard.statement) value = 'portfolio'
  menu.close()
  showAlerts(false)
  element('favorite').hidden = true
  bell.hidden = true
  dashboard.stop()
  overview.stop()
  movers.stop(value === 'movers' || (value === 'market' && !!selected?.fromMovers))
  if (value === 'portfolio') {
    selected = undefined
    fromOverview = false
  }
  quoteParent = undefined
  mode = value
  graphical = false
  cancelMarket()
  error.textContent = ''
  for (const id of ['portfolio', 'market', 'image', 'overview', 'movers']) element(id).hidden = id !== mode
  element('heading').textContent = mode === 'portfolio' ? 'Portfolio' : mode === 'image' ? 'Snapshot' : 'TradingView'
  previewToggle.hidden = mode !== 'portfolio'
  element('display').hidden = mode === 'overview' || mode === 'movers' || (mode === 'portfolio' && previewToggle.getAttribute('aria-expanded') !== 'true')
  element('providers').hidden = mode !== 'market'
  element('chartTools').hidden = mode !== 'market'
  element('search').hidden = mode !== 'market'
  element('gestures').hidden = mode !== 'market' && mode !== 'portfolio'
  openChart.hidden = mode === 'portfolio' || mode === 'overview' || mode === 'movers'
  pressed('mode', mode === 'movers' ? 'portfolio' : mode)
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
    overview.start(dashboard.statement?.holdings ?? [])
  } else if (mode === 'market') selectMarket()
  else if (mode === 'image') {
    render(savedSnapshot ?? message('TradingView snapshot', 'Choose a saved chart image'), 'Static image')
  }
}

element('mode').querySelectorAll('button').forEach(button => {
  button.onclick = () => {
    if (mode !== button.value) {
      if (button.value === 'market') resumeMarket()
      else setMode(button.value)
    }
    window.scrollTo(0, 0)
  }
})
symbol.onchange = () => {
  quoteParent = undefined
  graphical = false
  query.value = ''
  fromOverview = false
  selected = undefined
  selectMarket()
}
element('providers').querySelectorAll('button').forEach(button => {
  button.onclick = () => {
    query.value = ''
    if (button.value === provider) return
    quoteParent = undefined
    selected = undefined
    fromOverview = false
    graphical = false
    provider = button.value as Provider
    populateSymbols(lastSymbols[provider])
    selectMarket()
  }
})
for (const group of ['interval', 'style']) {
  element(group).querySelectorAll('button').forEach(button => {
    button.onclick = () => {
      if (group === 'style') {
        if (button.value !== style) toggleStyle()
        return
      }
      interval = Number(button.value)
      selectMarket()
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
    error.textContent = 'Could not read this snapshot. Choose a PNG or JPEG.'
  }
}

element('pick').onclick = async () => {
  if (!output.bridge) return file.click()
  try {
    const asset = await output.bridge.pickImageFromAlbum()
    if (asset) await snapshot('data:' + asset.mimeType + ';base64,' + asset.base64)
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
    const saved = JSON.parse(localStorage.getItem('lastChart') || 'null')
    if (saved && (saved.provider === 'stock' || saved.provider === 'kraken') &&
        (saved.provider === 'kraken' ? markets.includes(saved.market) : /^[A-Z][A-Z0-9.-]{0,11}$/.test(saved.market)) &&
        Number.isInteger(saved.interval) && intervals[saved.interval]) {
      provider = saved.provider
      interval = saved.interval
      style = saved.style === 'line' ? 'line' : 'candles'
      if ([6, 12, 24, 36, 48].includes(saved.visibleBars)) {
        visibleBars = saved.visibleBars
        zoomSelect.value = String(visibleBars)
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
  if (!document.hidden && ['portfolio', 'market', 'overview'].includes(mode)) setMode(mode)
})
