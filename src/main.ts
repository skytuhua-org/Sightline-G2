import './style.css'
import './favorites.css'
import './alerts.css'
import { mountAlerts, type PriceAlert } from './alerts.ts'
import { createFavorites, type Favorite } from './favorites.ts'
import { indicators, type Indicator } from './indicators.ts'
import { holdingBasis } from './basis.ts'
import { intervals, labels, markets, loadMarket, type Candle, type Provider } from './market.ts'
import { chartSymbol, hasUSChart } from './statement.ts'
import { portfolio, type Selection } from './portfolio.ts'
import stocks from '../ibkr-symbols.json'
import { chartFrame, decode, message, mirrorFrame, plot, preview, quote } from './display.ts'
import { pair, receive, share } from './mirror.ts'
import { portfolioPanel, holdingsPanel, chartPanel, simplePanel } from './hud.ts'
import { glasses } from './glasses.ts'
import { glassMenu, type Choice } from './menu.ts'
import { marketOverview } from './overview.ts'
import { moversView } from './movers.ts'
import { findMarket } from './search.ts'
import { voiceSearch } from './voice.ts'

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
const role = document.body.dataset.role
const error = element('error')
const shareButton = element<HTMLButtonElement>('share')
const file = element<HTMLInputElement>('file')
const device = element('device')
const openChart = element<HTMLAnchorElement>('open')
const query = element<HTMLInputElement>('query')
const voiceStatus = element('voiceStatus')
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
const chartTab = document.querySelector<HTMLButtonElement>('#mode [value="tab"]')!
let sharedFrame: HTMLCanvasElement | undefined
let previousMode = 'market'
let interval = 2
let style = 'candles'
let request: AbortController | undefined
let refresh: number
let stopSharing: (() => void) | undefined
let savedSnapshot: HTMLCanvasElement | undefined
let chartBars: Candle[] = []
let visibleBars = 24
let lastMarket: Provider = 'stock'
const lastSymbols: Partial<Record<Provider, string>> = {}
let redraw: (() => void) | undefined
let lastFrame: HTMLCanvasElement | undefined
let glassesFrame: HTMLCanvasElement | undefined
let glassesList: { title: string, items: string[], panel?: HTMLCanvasElement } | undefined
let noticeTimer: number | undefined
const notifications: PriceAlert[] = []
const menu = glassMenu(showOnGlasses, showListOnGlasses)
const favorites = createFavorites()
function currentMarket(): Favorite {
  return { provider, symbol: symbol.value }
}

function openFavorite(item: Favorite) {
  selected = undefined
  fromOverview = false
  query.value = ''
  provider = item.provider
  populateSymbols(item.symbol)
  setMode('market')
  window.scrollTo(0, 0)
}

favorites.mount(element('favorites'), element('favorite'),
  () => mode === 'market' && !(selected && provider === 'ibkr') ? currentMarket() : undefined,
  openFavorite)

function showOnGlasses(frame: HTMLCanvasElement) {
  glassesList = undefined
  glassesFrame = frame
  if (noticeTimer === undefined) output.show(frame)
}

function showListOnGlasses(title: string, items: string[], panel?: HTMLCanvasElement) {
  glassesList = { title, items, panel }
  if (noticeTimer === undefined) output.showList(title, items, panel)
}

function dismissAlert() {
  clearTimeout(noticeTimer)
  noticeTimer = undefined
  if (notifications.length) return showNextAlert()
  element('notice').textContent = ''
  if (glassesList) output.showList(glassesList.title, glassesList.items, glassesList.panel)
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
  if (action === 'cancel') return voice.cancel()
  if (noticeTimer !== undefined) {
    if (action === 'tap' || action === 'back' || typeof action === 'object') dismissAlert()
    return
  }
  if (typeof action === 'object') {
    if (menu.active) menu.select(action.select)
    return
  }
  if (action === 'back') {
    voice.cancel()
    if (menu.active) return menu.back()
    if (mode === 'tab') return setMode(previousMode)
    if (mode === 'movers') return openHomeMenu()
    if (mode === 'market' && fromOverview) return setMode('overview')
    if (mode === 'market' && selected?.pickerOffset !== undefined) return openPortfolioChartsMenu(selected.pickerOffset)
    if (mode === 'market' && selected) return setMode(selected.fromMovers ? 'movers' : 'portfolio')
    if (mode === 'portfolio' && !dashboard.overview) return dashboard.reset()
    return openHomeMenu()
  }
  if (menu.active) {
    if (action !== 'hold' && action !== 'release') menu.navigate(action)
    return
  }
  if (mode === 'image' && action === 'tap') return openHomeMenu()
  if (mode === 'overview' || mode === 'movers') {
    if (action !== 'hold' && action !== 'release') {
      if (mode === 'overview') overview.gesture(action)
      else movers.gesture(action)
    }
    return
  }
  if (action === 'tap' && sharedFrame && mode === 'tab') {
    setMode(previousMode)
    return
  }
  if (mode !== 'market' && mode !== 'portfolio') return
  if (action === 'hold') {
    if (mode === 'portfolio' && role === 'standalone') return dashboard.reset()
    return voice.start()
  }
  if (action === 'release') return void voice.finish()
  voice.cancel()
  query.value = ''
  if (action === 'tap' && mode === 'portfolio' && dashboard.overview) return openHomeMenu()
  if (action === 'tap' && mode === 'market') return openMenu()
  if (mode === 'portfolio') return dashboard.gesture(action)
  if (action === 'tap') return
  if (fromOverview) return setMode('overview')
  if (selected) return setMode(selected.fromMovers ? 'movers' : 'portfolio')
  const next = favorites.next(currentMarket(), action)
  if (next && (next.symbol !== symbol.value || next.provider !== provider)) return openFavorite(next)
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

function chartSettings(title: string) {
  const ticker = symbol.value + (provider === 'kraken' ? '/USD' : '')
  return chartPanel(title, ticker, labels[interval], chartBars, visibleBars, selected?.holding.currency)
}

function chooseInterval() {
  const periods: Choice[] = []
  labels.forEach((label, index) => {
    if (provider === 'stock' && intervals[index] === 240) return
    periods.push([label + (index === interval ? '  ·  Current' : ''), () => { interval = index; selectMarket() }])
  })
  menu.open('Interval', periods, openMenu, 0, chartSettings('Interval'))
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
  const choices: Choice[] = zoomLevels.map(([count, label]) => [
    count === visibleBars ? count + ' bars  ·  Current' : label, () => changeZoom(count)
  ])
  menu.open('Zoom', choices, openMenu, 0, chartSettings('Zoom'))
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
  if (role !== 'standalone' || selected || fromOverview) return
  try {
    localStorage.setItem('lastChart', JSON.stringify({ provider, market: symbol.value, interval, style, visibleBars, indicator }))
  } catch {}
}

function confirmExit() {
  menu.open('Exit Sightline?', [['Exit', () => { void output.bridge?.shutDownPageContainer(0) }]],
    openHomeMenu, 0, simplePanel('Exit Sightline?', 'Back to keep browsing'))
}

function openFavorites(back: () => void, offset = 0) {
  const items = favorites.items
  const choices: Choice[] = items.slice(offset, offset + 18).map(item =>
    [item.symbol + (item.provider === 'kraken' ? '/USD' : ''), () => openFavorite(item)])
  if (offset + 18 < items.length) choices.push(['More favorites', () => openFavorites(back, offset + 18)])
  menu.open('Favorites', choices, offset ? () => openFavorites(back, offset - 18) : back, 0,
    simplePanel('Favorites', 'Tap to open chart'))
}

function openPortfolioChartsMenu(offset = 0) {
  const data = dashboard.current
  if (!data?.holdings.length) {
    setMode('portfolio')
    dashboard.openHoldings()
    return
  }
  const pageSize = 17
  const slice = data.holdings.slice(offset, offset + pageSize)
  const options: Choice[] = slice.map((holding, index) => {
    const chartable = !!holding.contractId || hasUSChart(holding)
    const pnl = holding.unrealized === null ? '' : '   ' + holding.unrealized.toLocaleString('en-US', {
      maximumFractionDigits: 2, signDisplay: 'exceptZero'
    })
    const label = chartable ? holding.symbol + pnl : holding.symbol + ' (no chart)'
    return [label, () => {
      if (!chartable) return openPortfolioChartsMenu(offset)
      dashboard.focusHolding(data, offset + index)
      openHolding({ holding, account: data.selected, pickerOffset: offset })
    }]
  })
  if (offset + pageSize < data.holdings.length) {
    options.push(['More holdings…', () => openPortfolioChartsMenu(offset + pageSize)])
  }
  const heading = data.holdings.length > pageSize
    ? `Portfolio charts (${offset + 1}-${offset + slice.length}/${data.holdings.length})`
    : 'Portfolio charts'
  menu.open(heading, options, offset > 0 ? () => openPortfolioChartsMenu(offset - pageSize) : openHomeMenu,
    0, holdingsPanel(data, offset, slice.length))
}

function openHomeMenu() {
  const options: Choice[] = [
    ['Portfolio stats', () => {
      dashboard.reset()
      setMode('portfolio')
    }],
    ['Portfolio charts', () => openPortfolioChartsMenu(0)],
    ['Market overview', () => setMode('overview')],
    ['Stock & crypto charts', resumeMarket]
  ]
  if (dashboard.statement?.holdings.some(hasUSChart)) {
    options.push(['Portfolio movers', () => setMode('movers')])
  }
  if (favorites.items.length) {
    options.push(['Favorites', () => openFavorites(openHomeMenu)])
  }
  if (dashboard.accounts.length > 1) {
    for (const account of dashboard.accounts) {
      options.push(['IBKR ' + account.label, () => {
        setMode('portfolio')
        dashboard.chooseAccount(account.key)
      }])
    }
  }
  if (dashboard.canRefresh) options.push(['Refresh portfolio', () => setMode('portfolio')])
  if (sharedFrame) options.unshift(['TradingView tab', () => sharedFrame ? setMode('tab') : returnToView()])
  const data = dashboard.current
  let title = data?.net != null ? 'Portfolio · ' + data.currency + ' ' + data.net.toLocaleString('en-US') : 'Portfolio'
  if (data?.daily != null) title += ' · Day P&L ' + data.daily.toLocaleString('en-US', { signDisplay: 'exceptZero' })
  menu.open(title, options, confirmExit, 0, portfolioPanel(data), 'Exit…')
}

function openMenu() {
  const options: Choice[] = []
  if (redraw) options.push(['Zoom · ' + visibleBars + ' bars', chooseZoom])
  options.push(['Interval · ' + labels[interval], chooseInterval])
  options.push(['Indicator · ' + indicatorNames[indicator], () => {
    const choices: Choice[] = indicators.map(key => [
      indicatorNames[key] + (key === indicator ? '  ·  Current' : ''), () => changeIndicator(key)
    ])
    menu.open('Indicator', choices, openMenu, 0, chartSettings('Indicator'))
  }])
  options.push([style === 'line' ? 'Show candles' : 'Show line', toggleStyle])
  const average = holdingBasis(selected?.holding, provider)
  if (average !== undefined) {
    options.push([basisToggle.checked ? 'Hide cost basis' : 'Show cost basis', () => basisToggle.click()])
  }
  options.push(['Home menu', openHomeMenu])
  const current = currentMarket()
  if (!element('favorite').hidden) {
    options.push([favorites.has(current) ? 'Remove favorite' : 'Add to favorites', () => {
      favorites.toggle(current)
      returnToView()
    }])
  }
  if (favorites.items.length) options.push(['Favorites', () => openFavorites(openMenu)])
  options.push(['Portfolio charts', () => openPortfolioChartsMenu(0)])
  options.push(['Market overview', () => setMode('overview')])
  if (dashboard.statement?.holdings.some(hasUSChart)) options.push(['Portfolio movers', () => setMode('movers')])
  for (const button of element('providers').querySelectorAll('button')) {
    if (button.hidden || button.disabled || button.value === provider) continue
    options.push(['Switch to ' + button.textContent, () => button.click()])
  }
  if (sharedFrame) options.push(['TradingView tab', () => sharedFrame ? setMode('tab') : returnToView()])
  menu.open(symbol.value + '  ' + labels[interval], options, returnToView, 0, chartSettings('Chart tools'))
}

function search(text: string) {
  query.value = text
  if (/^(show (my )?)?portfolio[.!]?$/i.test(text.trim())) {
    setMode('portfolio')
    return
  }
  const ticker = text.trim().toUpperCase()
  const match = findMarket(text) ?? (/^[A-Z][A-Z0-9.-]{0,5}$/.test(ticker) ? { symbol: ticker, ibkr: true } : undefined)
  if (!match) {
    voiceStatus.textContent = 'Choose one listed market. Try “Apple”, “S P Y” or “Bitcoin”.'
    return
  }
  selected = undefined
  fromOverview = false
  provider = match.ibkr ? (provider === 'ibkr' && stocks.includes(match.symbol) ? 'ibkr' : 'stock') : 'kraken'
  populateSymbols(match.symbol)
  setMode('market')
  window.scrollTo(0, 0)
}

const voice = voiceSearch(() => output.bridge, search)
const overview = marketOverview(element('indices'), frame => render(frame, ''), ticker => {
  fromOverview = true
  selected = undefined
  provider = 'stock'
  populateSymbols(ticker)
  setMode('market')
})
function openHolding(selection: Selection) {
  fromOverview = false
  selected = selection
  provider = selection.holding.contractId ? 'ibkr' : 'stock'
  query.value = ''
  populateSymbols(chartSymbol(selection.holding.symbol))
  setMode('market')
  window.scrollTo(0, 0)
}
const dashboard = portfolio(render, openHolding)
const movers = moversView(element('moverList'), frame => render(frame, ''), holding => {
  openHolding({ holding, account: dashboard.statement!.selected, fromMovers: true })
})
element('showMovers').onclick = () => setMode('movers')
element('backPortfolio').onclick = () => setMode('portfolio')
element('lookup').onsubmit = event => {
  event.preventDefault()
  voice.cancel()
  search(query.value)
  query.blur()
}

function render(frame: HTMLCanvasElement, status: string, marketChart = false) {
  if (!marketChart) expandChart(false)
  phoneChart?.remove()
  phoneChart = undefined
  element('native').hidden = true
  screen.hidden = false
  latestBar.hidden = true
  preview(screen, frame)
  element('status').textContent = status
  lastFrame = frame
  if (!menu.active) showOnGlasses(frame)
  else if (menu.returnsTo(confirmExit) && mode === 'portfolio') openHomeMenu()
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
  clearTimeout(refresh)
  request?.abort()
}

function selectMarket() {
  menu.close()
  showAlerts(false)
  redraw = undefined
  chartBars = []
  cancelMarket()
  voiceStatus.textContent = ''
  const ibkr = provider === 'ibkr'
  const stock = provider === 'stock'
  const holding = selected?.holding
  element('basisToggle').hidden = holdingBasis(holding, provider) === undefined
  const holdingPath = ibkr && selected && holding?.contractId
    ? './portfolio/' + selected.account + '/' + holding.contractId : undefined
  if (stock && intervals[interval] === 240) interval = 3
  element('interval').querySelectorAll('button')[4].hidden = stock
  element('swipeHint').textContent = fromOverview ? 'Back to overview' : selected?.fromMovers ? 'Back to movers'
    : selected ? 'Back to portfolio' : favorites.items.length > 1 ? 'Change favorite' : 'Change market'
  element('tapHint').textContent = 'Chart menu'
  const supported = stocks.includes(symbol.value) || !!holding?.contractId
  element('providers').querySelector<HTMLButtonElement>('[value="ibkr"]')!.disabled = !supported
  element('providers').querySelector<HTMLButtonElement>('[value="stock"]')!.disabled = !!holding && !hasUSChart(holding)
  const market = symbol.value
  favorites.render()
  bell.hidden = ibkr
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
  const sourceName = stock ? 'Fintable' : ibkr ? 'IBKR' : 'Kraken'
  const cadence = stock ? 60 : 15
  render(message(title, 'Loading chart…'), '')
  const controller = new AbortController()
  request = controller
  async function load() {
    const timeout = window.setTimeout(() => controller.abort('timeout'), holdingPath ? 28000 : 15000)
    try {
      const result = await loadMarket(provider, market, period, controller.signal, holdingPath)
      if (controller.signal.aborted) return
      const { bars, source } = result
      if (holdingPath && holding && 'position' in result && result.position) {
        const position = result.position
        if (position.contractId !== holding.contractId || position.currency !== holding.currency) {
          throw Error('Position changed. Refresh the portfolio.')
        }
        holding.average = position.average
        holding.quantity = position.quantity
      }
      const average = holdingBasis(holding, provider)
      element('basisToggle').hidden = average === undefined
      saveChart()
      error.textContent = ''
      chartBars = bars
      const last = bars[bars.length - 1]
      const status = ibkr ? source.split(' · ').slice(1).join(' · ') : ''
      redraw = () => {
        const basis = basisToggle.checked ? average : undefined
        const frame = chartFrame(bars, ticker, label, style, visibleBars, holding?.currency, indicator, basis)
        render(frame, status, true)
        showPhoneChart(bars, basis)
        showBar(last)
      }
      redraw()
    } catch (failure) {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return
      redraw = undefined
      chartBars = []
      error.textContent = failure instanceof Error && !controller.signal.aborted
        ? failure.message : 'Check your connection and try again.'
      render(message(title, 'Data unavailable · tap for options'), sourceName + ' unavailable')
    } finally {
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
  voice.cancel()
  if (value === 'tab' && mode !== 'tab') previousMode = mode
  dashboard.stop()
  overview.stop()
  movers.stop(value === 'movers' || (value === 'market' && !!selected?.fromMovers))
  if (value === 'portfolio') {
    selected = undefined
    fromOverview = false
  }
  mode = value
  cancelMarket()
  stopSharing?.()
  error.textContent = ''
  for (const id of ['portfolio', 'market', 'image', 'tab', 'overview', 'movers']) element(id).hidden = id !== mode
  if (role === 'receiver') element('tab').hidden = true
  element('heading').textContent = mode === 'portfolio' ? 'Portfolio' : mode === 'image' ? 'Snapshot' : 'TradingView'
  previewToggle.hidden = mode !== 'portfolio'
  element('display').hidden = mode === 'overview' || mode === 'movers' || (mode === 'portfolio' && previewToggle.getAttribute('aria-expanded') !== 'true')
  element('receiving').hidden = !(role === 'receiver' && mode === 'tab')
  element('providers').hidden = mode !== 'market'
  element('chartTools').hidden = mode !== 'market'
  element('search').hidden = mode !== 'market' && (mode !== 'portfolio' || role === 'standalone')
  element('gestures').hidden = mode !== 'market' && mode !== 'portfolio'
  openChart.hidden = mode === 'portfolio' || mode === 'overview' || mode === 'movers'
  pressed('mode', mode === 'movers' ? 'portfolio' : mode)
  if (mode === 'portfolio') {
    element('swipeHint').textContent = 'Review holdings'
    element('tapHint').textContent = 'Menu or holding chart'
    dashboard.start()
  } else if (mode === 'movers') {
    element('heading').textContent = 'Portfolio movers'
    movers.start(dashboard.statement!)
    window.scrollTo(0, 0)
  } else if (mode === 'overview') {
    element('heading').textContent = 'Market overview'
    overview.start(dashboard.current?.holdings ?? [])
  } else if (mode === 'market') selectMarket()
  else if (mode === 'tab' && sharedFrame) render(sharedFrame, 'TradingView tab · desktop')
  else if (mode === 'image') {
    render(savedSnapshot ?? message('TradingView snapshot', 'Choose a saved chart image'), 'Static image')
  } else {
    render(message('TradingView', 'Select a chart tab to mirror'), 'Ready to share')
  }
}

element('mode').querySelectorAll('button').forEach(button => {
  if (button.value === 'tab') button.hidden = role !== 'sender'
  button.onclick = () => {
    if (mode !== button.value) {
      if (button.value === 'market' && mode !== 'tab') resumeMarket()
      else setMode(button.value)
    }
    window.scrollTo(0, 0)
  }
})
element('providers').querySelector<HTMLButtonElement>('[value="ibkr"]')!.hidden = role === 'standalone'
symbol.onchange = () => {
  voice.cancel()
  query.value = ''
  fromOverview = false
  selected = undefined
  selectMarket()
}
element('providers').querySelectorAll('button').forEach(button => {
  button.onclick = () => {
    voice.cancel()
    query.value = ''
    const keep = button.value !== 'kraken' && provider !== 'kraken'
    if (!keep) {
      selected = undefined
      fromOverview = false
    }
    provider = button.value as Provider
    populateSymbols(keep ? symbol.value : lastSymbols[provider])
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
    savedSnapshot = mirrorFrame(source, 'SNAPSHOT   /   STATIC IMAGE')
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

if (role === 'sender') {
  const permission = element<HTMLInputElement>('sharePortfolio')
  async function updateSharing(method: string) {
    permission.disabled = true
    try {
      const res = await fetch('./share-portfolio', { method, headers: { 'X-Sightline': 'portfolio' } })
      if (!res.ok) throw Error()
      permission.checked = await res.json()
    } catch {
      permission.checked = false
      error.textContent = 'Could not confirm portfolio sharing. Stop the desktop server to revoke access.'
    } finally {
      permission.disabled = false
    }
  }
  permission.onchange = () => updateSharing(permission.checked ? 'POST' : 'DELETE')
  void updateSharing('GET')
  openChart.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const tab = window.open('about:blank', '_blank')
    if (!tab) {
      error.textContent = 'Allow pop-ups or right-click Open TradingView and choose Open link in new tab.'
      return
    }
    tab.opener = null
    tab.location.replace(openChart.href)
    error.textContent = ''
  }
  element('pairing').hidden = false
  pair().catch(() => { element('pairNote').textContent = 'Restart Sightline to load the pairing code.' })
  shareButton.onclick = async () => {
    if (stopSharing) return stopSharing()
    error.textContent = ''
    shareButton.disabled = true
    try {
      stopSharing = await share(render, reason => {
        stopSharing = undefined
        shareButton.textContent = 'Share TradingView tab'
        if (mode === 'tab') {
          error.textContent = reason ?? ''
          render(message('TradingView', 'Sharing stopped'), 'Ready to share')
        }
      })
      if (mode !== 'tab') stopSharing?.()
      else if (stopSharing) shareButton.textContent = 'Stop sharing'
    } catch {
      error.textContent = 'Sharing did not start. Use Chrome or Edge and select a TradingView tab.'
    } finally {
      shareButton.disabled = false
    }
  }
  window.addEventListener('pagehide', () => stopSharing?.())
}

if (role === 'standalone') {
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
setMode('portfolio')
if (role !== 'sender') openHomeMenu()
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !menu.active && ['portfolio', 'market', 'overview'].includes(mode)) setMode(mode)
})
if (role === 'receiver') {
  receive((frame, status) => {
    const first = !sharedFrame
    sharedFrame = frame
    chartTab.hidden = false
    if (first) setMode('tab')
    else if (mode === 'tab') render(frame, status)
  }, () => {
    sharedFrame = undefined
    chartTab.hidden = true
    if (mode === 'tab') setMode(previousMode)
    else element('tapHint').textContent = mode === 'portfolio' ? 'Menu or holding chart' : 'Chart menu'
  })
}
