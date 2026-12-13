import './style.css'
import { intervals, labels, markets, loadMarket, type Candle, type Provider } from './market.ts'
import { chartSymbol, hasUSChart } from './statement.ts'
import { portfolio, type Selection } from './portfolio.ts'
import stocks from '../ibkr-symbols.json'
import { chartFrame, decode, message, mirrorFrame, plot, preview, quote } from './display.ts'
import { pair, receive, share } from './mirror.ts'
import { glasses } from './glasses.ts'
import { glassMenu, type Choice } from './menu.ts'
import { marketOverview } from './overview.ts'
import { findMarket } from './search.ts'
import { voiceSearch } from './voice.ts'

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const symbol = element<HTMLSelectElement>('symbol')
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
let visibleBars = 24
let lastMarket: Provider = 'stock'
const lastSymbols: Partial<Record<Provider, string>> = {}
let redraw: (() => void) | undefined
let lastFrame: HTMLCanvasElement | undefined
const menu = glassMenu(frame => output.show(frame))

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
  if (action === 'back') {
    voice.cancel()
    if (menu.active) return menu.back()
    if (mode === 'tab') return setMode(previousMode)
    if (mode === 'image' || mode === 'overview') return resumeMarket()
    if (mode === 'market' && fromOverview) return setMode('overview')
    if (mode === 'portfolio' && !dashboard.overview) return dashboard.reset()
    if (mode === 'market' && selected) return setMode('portfolio')
    if (mode === 'portfolio' && role === 'standalone') return resumeMarket()
    void output.bridge?.shutDownPageContainer(1)
    return
  }
  if (mode === 'image' && action === 'tap') return resumeMarket()
  if (mode === 'overview') {
    if (action !== 'hold' && action !== 'release') overview.gesture(action)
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
  if (menu.active) return menu.navigate(action)
  if (action === 'tap' && mode === 'portfolio' && dashboard.overview && role === 'standalone') return resumeMarket()
  if (action === 'tap' && (mode === 'market' || dashboard.overview)) return openMenu()
  if (mode === 'portfolio') return dashboard.gesture(action)
  if (action === 'tap') return
  if (selected) return setMode('portfolio')
  symbol.selectedIndex = (symbol.selectedIndex + action + symbol.length) % symbol.length
  selectMarket()
})

function returnToView() {
  if (lastFrame) output.show(lastFrame)
}

function resumeMarket() {
  selected = undefined
  fromOverview = false
  provider = lastMarket
  populateSymbols(lastSymbols[provider])
  setMode('market')
}

function openMenu() {
  const options: Choice[] = []
  if (mode === 'market') {
    if (redraw) {
      const count = visibleBars === 24 ? 12 : visibleBars === 12 ? 48 : 24
      options.push(['Zoom to ' + count + ' bars', () => {
        visibleBars = count
        if (redraw) redraw()
        else returnToView()
      }])
    }
    options.push(['Portfolio overview', () => {
      dashboard.reset()
      setMode('portfolio')
    }])
    options.push(['Market overview', () => setMode('overview')])
    options.push(['Interval · ' + labels[interval], () => {
      const periods: Choice[] = []
      labels.forEach((label, index) => {
        if (provider === 'stock' && intervals[index] === 240) return
        periods.push([label, () => { interval = index; selectMarket() }])
      })
      periods.push(['Back', openMenu])
      menu.open('Interval', periods, periods.findIndex(([name]) => name === labels[interval]))
    }])
    options.push([style === 'line' ? 'Show candles' : 'Show line', () => {
      style = style === 'line' ? 'candles' : 'line'
      pressed('style', style)
      if (redraw) redraw()
      else selectMarket()
    }])
    for (const button of element('providers').querySelectorAll('button')) {
      if (button.hidden || button.disabled || button.value === provider) continue
      options.push(['Switch to ' + button.textContent, () => button.click()])
    }
  } else {
    options.push(['Markets', resumeMarket])
    if (dashboard.accounts.length > 1) {
      for (const account of dashboard.accounts) {
        options.push(['IBKR ' + account.label, () => dashboard.chooseAccount(account.key)])
      }
    }
    if (dashboard.canRefresh) options.push(['Refresh portfolio', () => setMode('portfolio')])
  }
  if (sharedFrame) options.unshift(['TradingView tab', () => sharedFrame ? setMode('tab') : returnToView()])
  options.push(['Back', returnToView])
  menu.open(mode === 'market' ? symbol.value + '  ' + labels[interval] : 'Portfolio', options)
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
const dashboard = portfolio(render, selection => {
  fromOverview = false
  selected = selection
  provider = selection.holding.contractId ? 'ibkr' : 'stock'
  query.value = ''
  populateSymbols(chartSymbol(selection.holding.symbol))
  setMode('market')
  window.scrollTo(0, 0)
})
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
  if (!menu.active) output.show(frame)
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
  redraw = undefined
  cancelMarket()
  voiceStatus.textContent = ''
  const ibkr = provider === 'ibkr'
  const stock = provider === 'stock'
  const holding = selected?.holding
  const holdingPath = ibkr && selected && holding?.contractId
    ? './portfolio/' + selected.account + '/' + holding.contractId : undefined
  if (stock && intervals[interval] === 240) interval = 3
  element('interval').querySelectorAll('button')[4].hidden = stock
  element('swipeHint').textContent = selected ? 'Back to portfolio' : 'Change market'
  element('tapHint').textContent = 'Chart menu'
  const supported = stocks.includes(symbol.value) || !!holding?.contractId
  element('providers').querySelector<HTMLButtonElement>('[value="ibkr"]')!.disabled = !supported
  element('providers').querySelector<HTMLButtonElement>('[value="stock"]')!.disabled = !!holding && !hasUSChart(holding)
  const market = symbol.value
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
      const { bars, source } = await loadMarket(provider, market, period, controller.signal, holdingPath)
      if (controller.signal.aborted) return
      if (role === 'standalone' && !selected && !fromOverview) {
        try { localStorage.setItem('lastChart', JSON.stringify({ provider, market, interval, style })) } catch {}
      }
      error.textContent = ''
      const last = bars[bars.length - 1]
      const status = ibkr ? source.split(' · ').slice(1).join(' · ') : ''
      redraw = () => {
        const frame = chartFrame(bars, ticker, label, style, visibleBars, holding?.currency)
        render(frame, status, true)
        showPhoneChart(bars)
        showBar(last)
      }
      redraw()
    } catch (failure) {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return
      redraw = undefined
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
  function showPhoneChart(bars: Candle[]) {
    screen.hidden = true
    element('native').hidden = false
    const { price, percent, change } = quote(bars, holding?.currency)
    element('lastPrice').textContent = price
    element('fullSymbol').textContent = ticker
    element('change').textContent = percent + ' in ' + label
    element('change').className = change < 0 ? 'loss' : change > 0 ? 'gain' : ''
    phoneChart = plot(element('plot'), bars.slice(-32), label, style)
  }
  void load()
}

function setMode(value: string) {
  menu.close()
  voice.cancel()
  if (value === 'tab' && mode !== 'tab') previousMode = mode
  dashboard.stop()
  overview.stop()
  mode = value
  cancelMarket()
  stopSharing?.()
  error.textContent = ''
  for (const id of ['portfolio', 'market', 'image', 'tab', 'overview']) element(id).hidden = id !== mode
  if (role === 'receiver') element('tab').hidden = true
  element('heading').textContent = mode === 'portfolio' ? 'Portfolio' : mode === 'image' ? 'Snapshot' : 'TradingView'
  previewToggle.hidden = mode !== 'portfolio'
  element('display').hidden = mode === 'overview' || (mode === 'portfolio' && previewToggle.getAttribute('aria-expanded') !== 'true')
  element('receiving').hidden = !(role === 'receiver' && mode === 'tab')
  element('providers').hidden = mode !== 'market'
  element('chartTools').hidden = mode !== 'market'
  element('search').hidden = mode !== 'market' && (mode !== 'portfolio' || role === 'standalone')
  element('gestures').hidden = mode !== 'market' && mode !== 'portfolio'
  openChart.hidden = mode === 'portfolio' || mode === 'overview'
  pressed('mode', mode)
  if (mode === 'portfolio') {
    element('swipeHint').textContent = 'Review holdings'
    element('tapHint').textContent = role === 'standalone' ? 'Markets or holding chart' : 'Menu or holding chart'
    dashboard.start()
  } else if (mode === 'overview') {
    element('heading').textContent = 'Market overview'
    overview.start(dashboard.statement?.holdings ?? [])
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
  selected = undefined
  selectMarket()
}
element('providers').querySelectorAll('button').forEach(button => {
  button.onclick = () => {
    voice.cancel()
    query.value = ''
    const keep = button.value !== 'kraken' && provider !== 'kraken'
    if (!keep) selected = undefined
    provider = button.value as Provider
    populateSymbols(keep ? symbol.value : lastSymbols[provider])
    selectMarket()
  }
})
for (const group of ['interval', 'style']) {
  element(group).querySelectorAll('button').forEach(button => {
    button.onclick = () => {
      if (group === 'interval') interval = Number(button.value)
      else style = button.value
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
      populateSymbols(saved.market)
    }
  } catch {}
}
setMode(role === 'standalone' ? 'market' : 'portfolio')
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && ['portfolio', 'market', 'overview'].includes(mode)) setMode(mode)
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
