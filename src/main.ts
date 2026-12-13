import './style.css'
import { intervals, labels, markets, loadMarket } from './market.ts'
import stocks from '../ibkr-symbols.json'
import { chartFrame, decode, message, mirrorFrame, preview } from './display.ts'
import { pair, receive, share } from './mirror.ts'
import { glasses } from './glasses.ts'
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

let mode = 'market'
let ibkr = false
let interval = 2
let style = 'candles'
let request: AbortController | undefined
let refresh: number
let stopSharing: (() => void) | undefined
let mirrored = false
let savedSnapshot: HTMLCanvasElement | undefined

function populateSymbols() {
  const list = ibkr ? stocks : markets
  symbol.replaceChildren(...list.map(name => new Option(ibkr ? name : name + ' / USD', name)))
  pressed('providers', ibkr ? 'ibkr' : 'kraken')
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
  if (mode !== 'market' || mirrored) return
  if (action === 'hold') return voice.start()
  if (action === 'release') return void voice.finish()
  voice.cancel()
  query.value = ''
  if (action === 'tap') interval = (interval + 1) % intervals.length
  else symbol.selectedIndex = (symbol.selectedIndex + action + symbol.length) % symbol.length
  selectMarket()
})

function search(text: string) {
  query.value = text
  const match = findMarket(text)
  if (!match) {
    voiceStatus.textContent = 'Choose one listed market. Try “Apple”, “S P Y” or “Bitcoin”.'
    return
  }
  ibkr = match.ibkr
  populateSymbols()
  symbol.value = match.symbol
  selectMarket()
}

const voice = voiceSearch(() => output.bridge, search)
element('lookup').onsubmit = event => {
  event.preventDefault()
  voice.cancel()
  search(query.value)
  query.blur()
}

function render(frame: HTMLCanvasElement, status: string) {
  preview(element<HTMLCanvasElement>('glass'), frame)
  element('status').textContent = status
  output.show(frame)
}

function cancelMarket() {
  clearTimeout(refresh)
  request?.abort()
}

function selectMarket() {
  cancelMarket()
  voiceStatus.textContent = ''
  const market = symbol.value
  const period = intervals[interval]
  const label = labels[interval]
  const ticker = ibkr ? market : market + '/USD'
  const title = ticker + '  ' + label
  pressed('interval', String(interval))
  pressed('style', style)
  const exchange = ['SPY', 'IWM'].includes(market) ? 'AMEX' : 'NASDAQ'
  const pair = ibkr ? exchange + ':' + market : 'KRAKEN:' + market + 'USD'
  openChart.href = 'https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(pair) + '&interval=' + (period === 1440 ? 'D' : period)
  error.textContent = ''
  render(message(title, 'Loading candles…'), ibkr ? 'Connecting to IBKR' : 'Connecting to Kraken')
  const controller = new AbortController()
  request = controller
  async function load() {
    const timeout = window.setTimeout(() => controller.abort('timeout'), 10000)
    try {
      const { bars, source } = await loadMarket(ibkr, market, period, controller.signal)
      if (controller.signal.aborted) return
      error.textContent = ''
      render(chartFrame(bars, ticker, label, style, source), source + ' · checks every 15s')
    } catch (failure) {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return
      if (ibkr) {
        error.textContent = failure instanceof Error && !controller.signal.aborted
          ? failure.message : 'Check the IBKR Gateway and local connection.'
      }
      render(message(title, 'Data unavailable · retrying'), ibkr ? 'IBKR unavailable' : 'Check your connection or clock')
    } finally {
      clearTimeout(timeout)
      if (controller === request && mode === 'market' && !mirrored) {
        refresh = window.setTimeout(controller.signal.aborted ? selectMarket : load, 15000)
      }
    }
  }
  void load()
}

function setMode(value: string) {
  voice.cancel()
  mode = value
  cancelMarket()
  stopSharing?.()
  error.textContent = ''
  for (const id of ['market', 'image', 'tab']) element(id).hidden = id !== mode
  element('providers').hidden = mode !== 'market' || role === 'standalone'
  element('search').hidden = element('providers').hidden
  element('gestures').hidden = mode !== 'market'
  pressed('mode', mode)
  if (mode === 'market') selectMarket()
  else if (mode === 'image') {
    render(savedSnapshot ?? message('TradingView snapshot', 'Choose a saved chart image'), 'Static image')
  } else {
    render(message('TradingView', 'Select a chart tab to mirror'), 'Ready to share')
  }
}

element('mode').querySelectorAll('button').forEach(button => {
  if (button.value === 'tab') button.hidden = role !== 'sender'
  button.onclick = () => { if (mode !== button.value) setMode(button.value) }
})
symbol.onchange = () => {
  voice.cancel()
  query.value = ''
  selectMarket()
}
element('providers').querySelectorAll('button').forEach(button => {
  button.onclick = () => {
    voice.cancel()
    query.value = ''
    ibkr = button.value === 'ibkr'
    populateSymbols()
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
    if (mode === 'image' && !mirrored) render(savedSnapshot, 'Static image')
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

setMode('market')
if (role === 'receiver') {
  receive((frame, status) => {
    voice.cancel()
    mirrored = true
    cancelMarket()
    element('controls').hidden = element('gestures').hidden = true
    element('receiving').hidden = false
    error.textContent = ''
    render(frame, status)
  }, () => {
    mirrored = false
    element('controls').hidden = false
    element('receiving').hidden = true
    setMode(mode)
  })
}
