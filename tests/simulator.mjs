import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

if (!existsSync('dist/index.html')) {
  console.error('dist/index.html is missing. Run npm run build first.')
  process.exit(1)
}

function openPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

function start(command, args) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  return { child, output: () => output }
}

async function waitFor(check, description, attempts = 100) {
  let lastError
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const result = await check()
      if (result) return result
    } catch (error) {
      lastError = error
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw Error('Timed out waiting for ' + description + (lastError ? ': ' + lastError.message : ''))
}

async function analyzePng(browser, buffer) {
  const page = await browser.newPage()
  try {
    return await page.evaluate(async dataUrl => {
      const image = new Image()
      image.src = dataUrl
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
      let lit = 0
      let total = 0
      for (let index = 0; index < pixels.data.length; index += 4) {
        const alpha = pixels.data[index + 3]
        if (alpha > 20) lit++
        total += alpha
        pixels.data[index] = 0
        pixels.data[index + 1] = alpha
        pixels.data[index + 2] = 0
        pixels.data[index + 3] = 255
      }
      context.putImageData(pixels, 0, 0)
      return {
        width: canvas.width,
        height: canvas.height,
        lit,
        meanAlpha: total / (canvas.width * canvas.height),
        composite: canvas.toDataURL('image/png')
      }
    }, 'data:image/png;base64,' + buffer.toString('base64'))
  } finally {
    await page.close()
  }
}

// Injected before the app bundle. Seeds a valid multi-page portfolio in
// localStorage, wraps the host bridge so every outbound page container and
// inbound glasses event is mirrored to the console as a compact [probe] line
// (the automation API exposes the webview console, which is the only
// deterministic content channel back to this harness), and mocks Fintable.
const mockScript = String.raw`(() => {
  // Seed a valid portfolio before the app starts: 21 US holdings so the
  // Holdings list paginates (19 rows + More…) and Movers batch-loads, plus a
  // full metric set so the portfolio stats page paginates at 6 rows per page.
  try {
    const period = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
    const names = ['MSFT', 'AMD']
    for (let index = 0; index < 19; index++) names.push('T' + (100 + index))
    const holdings = names.map((symbol, index) => {
      const price = 120 + index
      return {
        symbol, name: symbol + ' INC', exchange: 'NASDAQ', assetClass: 'STK', currency: 'USD',
        quantity: 5, price, value: 5 * price, average: price - 20, unrealized: 100, realized: null
      }
    })
    localStorage.setItem('sightline.portfolio.v1', JSON.stringify({
      holdings, period, currency: 'USD',
      net: 25350, daily: 12.5, unrealized: 2100, realized: 14, cash: 3000,
      buyingPower: 1200, available: 56, excess: 1, margin: 2,
      source: { broker: 'ibkr', label: 'IBKR Activity Statement', kind: 'positions', estimated: false }
    }))
  } catch (error) {}

  const plog = line => { try { console.info('[probe] ' + line) } catch (error) {} }

  function describe(method, data) {
    try {
      if (method === 'createStartUpPageContainer' || method === 'rebuildPageContainer') {
        return {
          m: method,
          t: (data.textObject || []).map(part => [part.containerID, part.content]),
          i: ((data.listObject || [])[0] || {}).itemContainer
            ? data.listObject[0].itemContainer.itemName : []
        }
      }
      if (method === 'textContainerUpgrade') return { m: 'patch', id: data.containerID, c: data.content }
      if (method === 'updateImageRawData') return { m: 'img', id: data.containerID }
      return { m: method }
    } catch (error) { return { m: method + '-describe-error' } }
  }

  function wrapBridge(bridge) {
    if (!bridge || bridge.__probeWrapped || typeof bridge.callHandler !== 'function') return
    const original = bridge.callHandler
    bridge.callHandler = async function (name, payload) {
      try {
        const parsed = typeof payload === 'string' ? JSON.parse(payload) : payload
        if (parsed && typeof parsed.method === 'string') plog('out ' + JSON.stringify(describe(parsed.method, parsed.data)))
      } catch (error) {}
      return original.apply(this, arguments)
    }
    try { bridge.__probeWrapped = true } catch (error) {}
    plog('bridge-wrapped')
  }
  wrapBridge(window.flutter_inappwebview)
  const bridgePoll = window.setInterval(() => wrapBridge(window.flutter_inappwebview), 25)
  window.setTimeout(() => window.clearInterval(bridgePoll), 20000)

  let realListener
  Object.defineProperty(window, '_listenEvenAppMessage', {
    configurable: true,
    get() { return realListener },
    set(fn) {
      realListener = function (message) {
        try {
          if (message && message.method === 'evenHubEvent' && Array.isArray(message.data)) {
            plog('in ' + message.data[0] + ' ' + JSON.stringify(message.data[1]))
          }
        } catch (error) {}
        return fn.apply(this, arguments)
      }
    }
  })

  const minuteCount = { '1min': 1, '5min': 5, '15min': 15, '1hour': 60, '1day': 1440, '1week': 10080, '1month': 43200 }
  const originalFetch = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
    const url = new URL(raw, window.location.href)
    if (url.hostname !== 'fintable.io') {
      if (['finnhub.io', 'ndcdyn.interactivebrokers.com', 'www.tradingview.com'].includes(url.hostname)) {
        return new Response(JSON.stringify({ error: 'blocked by simulator mock' }), {
          status: 404, headers: { 'Content-Type': 'application/json' }
        })
      }
      return originalFetch(input, init)
    }
    const parts = url.pathname.split('/')
    const symbol = decodeURIComponent(parts[4] || 'AAPL').toUpperCase()
    const timeframe = url.searchParams.get('timeframe') || '15min'
    const minutes = minuteCount[timeframe] || 15
    const seed = [...symbol].reduce((total, character) => total + character.charCodeAt(0), 0)
    const base = 100 + seed % 90
    const now = Math.floor(Date.now() / 60000) * 60000
    const bars = Array.from({ length: 320 }, (_, index) => {
      const wave = Math.sin((index + seed) / 7) * 1.8 + Math.cos(index / 13) * 0.7
      const open = base + wave
      const close = open + Math.sin((index + seed) / 5) * 0.45
      return {
        timestamp: new Date(now - (319 - index) * minutes * 60000).toISOString(),
        open: open.toFixed(4),
        high: (Math.max(open, close) + 0.8).toFixed(4),
        low: (Math.min(open, close) - 0.8).toFixed(4),
        close: close.toFixed(4),
        volume: String(1000 + index)
      }
    })
    return new Response(JSON.stringify({ data: { currency: 'USD', symbol, timeframe, bars } }), {
      status: 200, headers: { 'Content-Type': 'application/json' }
    })
  }
})()
`

const mimeTypes = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.json', 'application/json'], ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'], ['.svg', 'image/svg+xml'],
  ['.woff2', 'font/woff2']
])

function staticServer() {
  const root = path.resolve('dist')
  return createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/simulator-mock.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
      return response.end(mockScript)
    }
    const pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)
    const file = path.normalize(path.join(root, pathname))
    if (!file.startsWith(root + path.sep) || !existsSync(file)) {
      response.writeHead(404)
      return response.end('not found')
    }
    let body = readFileSync(file)
    if (pathname === '/index.html') {
      const html = body.toString('utf8').replace(
        '<script type="module"',
        '<script src="/simulator-mock.js"></script>\n  <script type="module"'
      )
      body = Buffer.from(html)
    }
    response.writeHead(200, {
      'Content-Type': mimeTypes.get(path.extname(file)) ?? 'application/octet-stream',
      'Cache-Control': 'no-store'
    })
    response.end(body)
  })
}

const require = createRequire(import.meta.url)
const binaryName = process.platform === 'win32' ? 'evenhub-simulator.exe' : 'evenhub-simulator'
const simulatorBinary = require.resolve(`@evenrealities/sim-${process.platform}-${process.arch}/bin/${binaryName}`)
const appPort = Number(process.env.SIMULATOR_APP_PORT) || await openPort()
const automationPort = Number(process.env.SIMULATOR_AUTOMATION_PORT) || await openPort()
const origin = `http://127.0.0.1:${appPort}`
const automation = `http://127.0.0.1:${automationPort}`
const artifacts = path.join(os.tmpdir(), `sightline-simulator-${process.pid}`)
mkdirSync(artifacts, { recursive: true })

const server = staticServer()
await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(appPort, '127.0.0.1', resolve)
})
const simulator = start(simulatorBinary, [origin, '--automation-port', String(automationPort)])
console.log('Simulator target ' + origin + ' · automation ' + automation)
const browser = await chromium.launch()
const screens = new Map()

async function api(pathname, options) {
  const response = await fetch(automation + pathname, options)
  if (!response.ok) throw Error(pathname + ' returned ' + response.status)
  return response
}

async function input(action, settle = 550) {
  await api('/api/input', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action })
  })
  await new Promise(resolve => setTimeout(resolve, settle))
}

// Scrolls on a native list never round-trip through the app, so a short
// settle is enough; overshooting clamps at the last row, which makes list
// navigation deterministic without reading the focus position.
async function scrollList(direction, count) {
  for (let step = 0; step < count; step++) await input(direction, 190)
}

async function shotHash() {
  const response = await api('/api/screenshot/glasses')
  const raw = Buffer.from(await response.arrayBuffer())
  return createHash('sha256').update(raw).digest('hex')
}

async function screenshot(name) {
  const response = await api('/api/screenshot/glasses')
  const raw = Buffer.from(await response.arrayBuffer())
  const analysis = await analyzePng(browser, raw)
  if (analysis.width !== 576 || analysis.height !== 288) throw Error(name + ' has unexpected framebuffer size')
  if (analysis.lit < 100) throw Error(name + ' is blank or nearly blank')
  writeFileSync(path.join(artifacts, name + '-raw.png'), raw)
  writeFileSync(path.join(artifacts, name + '.png'), Buffer.from(analysis.composite.split(',')[1], 'base64'))
  const hash = createHash('sha256').update(raw).digest('hex')
  screens.set(name, { hash, ...analysis })
  return screens.get(name)
}

async function consoleEntries() {
  return (await (await api('/api/console')).json()).entries
}

async function expectConsoleClean() {
  const bad = (await consoleEntries()).filter(entry =>
    entry.message.startsWith('[uncaught]') || entry.message.startsWith('[unhandledrejection]') ||
    (entry.level === 'error' && !entry.message.startsWith('[fetch]'))
  )
  if (bad.length) throw Error('Simulator console errors: ' + bad.map(entry => entry.message).join(' | '))
}

// ---- Bridge-traffic probe: rebuild what the glasses show from [probe] lines.
// The automation API rejects negative since_id values, so the first poll
// fetches the full buffer and later polls advance strictly by entry id.
let consoleCursor
const probeLines = []
async function collectProbes() {
  try {
    const query = consoleCursor === undefined ? '' : '?since_id=' + consoleCursor
    const payload = await (await api('/api/console' + query)).json()
    for (const entry of payload.entries) {
      consoleCursor = consoleCursor === undefined ? entry.id : Math.max(consoleCursor, entry.id)
      const at = entry.message.indexOf('[probe] ')
      if (at >= 0) probeLines.push(entry.message.slice(at + '[probe] '.length))
    }
  } catch {}
}

function scanScreens(from) {
  const list = []
  let current
  for (let index = from; index < probeLines.length; index++) {
    const line = probeLines[index]
    if (!line.startsWith('out ')) continue
    let record
    try { record = JSON.parse(line.slice(4)) } catch { continue }
    if (record.m === 'createStartUpPageContainer' || record.m === 'rebuildPageContainer') {
      current = { texts: new Map(record.t), items: record.i || [], images: 0, line: index }
      list.push(current)
    } else if (record.m === 'patch' && current) {
      current.texts.set(record.id, record.c)
    } else if (record.m === 'img' && current) {
      current.images++
    }
  }
  return list
}

function probeTail() {
  return '\nRecent bridge traffic:\n' + probeLines.slice(-14).map(line => '  ' + line.slice(0, 300)).join('\n')
}

// Marks the probe stream after flushing everything already emitted, so a
// later wait only scans bridge traffic caused by the next input.
async function probeMark() {
  await collectProbes()
  return probeLines.length
}

// Waits for a glasses screen matching `matcher`, considering only bridge
// traffic at or after `mark` so stale content can never satisfy a later step.
async function waitForScreen(mark, description, matcher, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs
  let matched
  while (Date.now() < deadline) {
    await collectProbes()
    for (const screen of scanScreens(mark)) {
      try {
        if (matcher(screen)) return screen
      } catch {}
    }
    matched = scanScreens(mark).at(-1)
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  throw Error('Timed out waiting for ' + description +
    (matched ? '\nLast seen items: ' + JSON.stringify(matched.items) +
      '\nLast seen texts: ' + JSON.stringify([...matched.texts.values()]).slice(0, 500) : '') + probeTail())
}

function textJoin(screen) {
  return [...screen.texts.values()].join('\n')
}

const moreRow = 'More…'
const expectedHomeItems = ['Holdings', 'Movers', 'Overview', 'Exit…']
const homeScreen = screen =>
  JSON.stringify(screen.items) === JSON.stringify(expectedHomeItems) && /\$25,350/.test(textJoin(screen))

function itemsExact(expected) {
  return screen => JSON.stringify(screen.items) === JSON.stringify(expected)
}

function normalizeTime(text) {
  // Quote footers embed the minute-aligned bar time; ignore it when comparing.
  return text.replace(/\d{2}-\d{2} \d{2}:\d{2}/g, '<time>')
}

async function step(name, capture) {
  const shot = await screenshot(name)
  console.log('  ' + name + ' · lit=' + shot.lit + ' hash=' + shot.hash.slice(0, 12))
  return shot
}

// Image frames upload as four tiles; capture until two consecutive raw frames
// are byte-identical so partial uploads and animations cannot win the race.
async function stepSettled(name, minimumLit) {
  let previous
  for (let attempt = 0; attempt < 60; attempt++) {
    const shot = await screenshot(name)
    if (previous && shot.hash === previous.hash && shot.lit >= minimumLit) {
      console.log('  ' + name + ' · lit=' + shot.lit + ' hash=' + shot.hash.slice(0, 12) + ' · settled')
      return shot
    }
    previous = shot
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  throw Error('Framebuffer never settled for ' + name)
}

try {
  await waitFor(async () => {
    try {
      return (await fetch(origin)).ok
    } catch { return false }
  }, 'static app server')
  await waitFor(async () => {
    try {
      return (await fetch(automation + '/api/ping')).ok
    } catch { return false }
  }, 'simulator automation')

  // ---- Startup: the seeded portfolio must produce the full Home menu.
  const home = await waitForScreen(0, 'seeded Home menu', homeScreen, 20000)
  const homeRows = textJoin(home)
  if (!/AS OF \d{4}-\d{2}-\d{2}/.test(homeRows)) throw Error('Home panel is missing the statement period')
  for (const row of ['Day P&L', '+12.5', 'Unrealized', '+2,100', 'Cash', '$3,000']) {
    if (!homeRows.includes(row)) throw Error('Home panel is missing seeded row content: ' + row)
  }
  const homeShot = await step('01-home')

  // ---- Holdings page 1: tap selects the first row (focus resets after rebuilds).
  let mark = await probeMark()
  await input('click')
  const holdings1 = await waitForScreen(mark, 'Holdings page 1', screen =>
    screen.items.length === 20 && screen.items.at(-1) === moreRow &&
    textJoin(screen).includes('HOLDINGS') && textJoin(screen).includes('1–19 / 21'))
  if (!holdings1.items[0].startsWith('MSFT')) throw Error('First holding row is not MSFT: ' + holdings1.items[0])
  if (!holdings1.items[0].includes('$600') || !holdings1.items[0].includes('+100')) {
    throw Error('MSFT row is missing seeded value/P&L: ' + holdings1.items[0])
  }
  if (!holdings1.items[1].startsWith('AMD')) throw Error('Second holding row is not AMD: ' + holdings1.items[1])
  for (const row of holdings1.items.slice(0, 19)) {
    // Every seeded holding is worth 5 × its price with +100 unrealized P&L.
    if (!/^[A-Z0-9.]+\s+\$[\d,]+(\.\d+)?\s+\+100$/.test(row)) throw Error('Malformed holding row: ' + row)
  }
  await step('02-holdings-page1')

  // ---- Page forward with More… (scroll overshoot clamps on the last row).
  mark = await probeMark()
  await scrollList('down', 24)
  await input('click')
  const holdings2 = await waitForScreen(mark, 'Holdings page 2', screen =>
    screen.items.length === 2 && !screen.items.includes(moreRow) && textJoin(screen).includes('20–21 / 21'))
  const pageTwoSymbols = holdings2.items.map(row => row.split(/\s+/)[0])
  if (pageTwoSymbols.length !== 2 || !pageTwoSymbols.every(symbol => /^T11[78]$/.test(symbol))) {
    throw Error('Unexpected holdings on page 2: ' + pageTwoSymbols.join(','))
  }
  await step('03-holdings-page2')

  // ---- Open the first holding on page 2; the quote must match that row's symbol.
  mark = await probeMark()
  await input('click')
  const firstSymbol = pageTwoSymbols[0]
  const holdingQuote = await waitForScreen(mark, firstSymbol + ' quote', screen =>
    textJoin(screen).startsWith(firstSymbol + '  5D · 15M'))
  const quoteRows = textJoin(holdingQuote)
  for (const row of ['High', 'Low', 'Open', 'Historical']) {
    if (!quoteRows.includes(row)) throw Error('Holding quote is missing ' + row)
  }
  if (quoteRows.includes('Average cost')) throw Error('Holding quote must not display removed Average cost row')
  if (!/\+\d+\.\d{2}%|-\d+\.\d{2}%/.test(quoteRows)) throw Error('Holding quote is missing a signed percent')
  await step('04-holding-quote')

  // ---- Swipe down/up cycles sibling holding quotes.
  mark = await probeMark()
  await input('down')
  const secondSymbol = pageTwoSymbols[1]
  await waitForScreen(mark, secondSymbol + ' quote after swipe', screen =>
    textJoin(screen).startsWith(secondSymbol + '  5D · 15M'))
  await step('05-holding-next')
  mark = await probeMark()
  await input('up')
  await waitForScreen(mark, firstSymbol + ' quote after swipe back', screen =>
    textJoin(screen).startsWith(firstSymbol + '  5D · 15M'))

  // ---- Quote options, then the PNG chart with its average-cost basis line.
  mark = await probeMark()
  await input('click')
  const holdingOptions = await waitForScreen(mark, 'holding quote options', screen =>
    screen.items.length >= 2 && screen.items[0] === 'Show chart' && screen.items[1] === 'Time period')
  if (!holdingOptions.items.includes('Add favorite')) throw Error('Holding options are missing Add favorite')
  if (!textJoin(holdingOptions).includes('QUOTE') || !textJoin(holdingOptions).includes(firstSymbol)) {
    throw Error('Holding options panel is missing QUOTE/' + firstSymbol)
  }
  await step('06-holding-options')
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'holding chart image upload', screen => screen.images >= 4, 15000)
  const chartShot = await stepSettled('07-holding-chart', 800)

  // ---- Back from the chart redraws the quote (not the options menu).
  mark = await probeMark()
  await input('double_click')
  const quoteRestored = await waitForScreen(mark, firstSymbol + ' quote after chart Back', screen =>
    textJoin(screen).startsWith(firstSymbol + '  5D · 15M'))
  if (normalizeTime(textJoin(quoteRestored)).startsWith(normalizeTime(textJoin(holdingQuote))) === false) {
    throw Error('Restored quote content diverges from pre-chart quote')
  }
  await step('08-holding-quote-restored')

  // ---- Re-entering the chart must reproduce the deterministic frame exactly.
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'holding options again', screen => screen.items[0] === 'Show chart')
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'holding chart image upload again', screen => screen.images >= 4, 15000)
  const chartAgain = await stepSettled('07b-holding-chart-revisit', 800)
  if (chartAgain.hash !== chartShot.hash) {
    throw Error('Chart framebuffer is not deterministic across repeat visits: ' +
      chartShot.hash.slice(0, 12) + ' vs ' + chartAgain.hash.slice(0, 12))
  }
  console.log('  chart framebuffer deterministic across repeat visits')

  // ---- Back chain: chart → quote → Holdings page 2 → page 1 → Home.
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, firstSymbol + ' quote after second chart', screen =>
    textJoin(screen).startsWith(firstSymbol + '  5D · 15M'))
  mark = await probeMark()
  await input('double_click')
  const holdings2restored = await waitForScreen(mark, 'Holdings page 2 restoration', screen =>
    screen.items.length === 2 && textJoin(screen).includes('20–21 / 21'))
  if (JSON.stringify(holdings2restored.items) !== JSON.stringify(holdings2.items)) {
    throw Error('Holdings page 2 rows changed across restoration')
  }
  const holdings2shot = await step('09-holdings-page2-restored')
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'Holdings page 1 restoration', screen =>
    screen.items.length === 20 && screen.items.at(-1) === moreRow && textJoin(screen).includes('1–19 / 21'))
  await step('10-holdings-page1-restored')
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'Home after Holdings Back chain', homeScreen)
  const homeAfterHoldings = await step('11-home-after-holdings')
  if (homeAfterHoldings.hash !== homeShot.hash) throw Error('Home framebuffer changed after Holdings Back chain')

  // ---- Movers: loading message, deterministic rows sorted by |percent|.
  mark = await probeMark()
  await scrollList('down', 1)
  await input('click')
  const movers = await waitForScreen(mark, 'Movers list', screen =>
    screen.items.length === 11 && screen.items.at(-1) === 'Check more holdings' &&
    /MOVERS/.test(textJoin(screen)), 20000)
  if (!/\d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}|Since \d{4}-\d{2}-\d{2}/.test(textJoin(movers))) {
    throw Error('Movers title is missing the statement date range: ' + textJoin(movers).split('\n')[0])
  }
  const moverRows = movers.items.slice(0, 10).map(row => {
    const match = /^(\S+)\s+([+-][\d,]+\.\d+)%\s+\$([\d.]+)/.exec(row)
    if (!match) throw Error('Malformed mover row: ' + row)
    return { symbol: match[1], percent: Number(match[2].replaceAll(',', '')), price: Number(match[3]) }
  })
  const magnitudes = moverRows.map(row => Math.abs(row.percent))
  for (let index = 1; index < magnitudes.length; index++) {
    if (magnitudes[index] > magnitudes[index - 1]) {
      throw Error('Movers are not sorted by magnitude: ' + JSON.stringify(magnitudes))
    }
  }
  if (!moverRows.some(row => row.percent < 0)) console.log('  note: every seeded mover gained in this run')
  await step('12-movers')

  // ---- Open the top mover; swipes must follow the movers order, not holdings order.
  mark = await probeMark()
  await input('click')
  const topMover = moverRows[0].symbol
  await waitForScreen(mark, topMover + ' mover quote', screen => textJoin(screen).startsWith(topMover + '  5D · 15M'))
  await step('13-mover-quote')
  mark = await probeMark()
  await input('down')
  const runnerUp = moverRows[1].symbol
  await waitForScreen(mark, runnerUp + ' mover quote after swipe', screen =>
    textJoin(screen).startsWith(runnerUp + '  5D · 15M'))
  await step('14-mover-next')
  mark = await probeMark()
  await input('up')
  await waitForScreen(mark, topMover + ' mover quote after swipe back', screen =>
    textJoin(screen).startsWith(topMover + '  5D · 15M'))

  // ---- Back restores the Movers list content exactly, then Home.
  mark = await probeMark()
  await input('double_click')
  const moversRestored = await waitForScreen(mark, 'Movers restoration', screen =>
    screen.items.length === 11 && screen.items.at(-1) === 'Check more holdings')
  if (JSON.stringify(moversRestored.items) !== JSON.stringify(movers.items)) {
    throw Error('Movers rows changed across restoration')
  }
  await step('15-movers-restored')

  // ---- "Check more holdings" extends the batch; 20 rows plus a continuation
  // row exceed one page, so the list paginates with a range title and More….
  mark = await probeMark()
  await scrollList('down', 13)
  await input('click')
  const moversMore = await waitForScreen(mark, 'Movers second batch', screen =>
    screen.items.length === 20 && screen.items.at(-1) === moreRow && /MOVERS/.test(textJoin(screen)), 20000)
  if (!textJoin(moversMore).includes('1–19 / 21')) {
    throw Error('Movers second batch is missing its paging range: ' + textJoin(moversMore).split('\n')[0])
  }
  const grownCount = moversMore.items.filter(row => /[+-][\d,]+\.\d+%/.test(row)).length
  if (grownCount !== 19) throw Error('Movers second batch page 1 should hold 19 rows, found ' + grownCount)
  await step('16-movers-second-batch')
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'Home after Movers', homeScreen)
  await step('17-home-after-movers')

  // ---- Overview: seeded holdings join SPY/QQQ, rows carry close and change.
  mark = await probeMark()
  await scrollList('down', 2)
  await input('click')
  const overview = await waitForScreen(mark, 'Overview rows', screen =>
    screen.items.length === 4 && screen.items[0].startsWith('SPY') && screen.items[1].startsWith('QQQ'), 15000)
  for (const row of overview.items) {
    if (!/^[A-Z0-9.]+\s+\$[\d.]+\s+[+-]\d+\.\d{2}%$/.test(row)) {
      throw Error('Malformed overview row: ' + row)
    }
  }
  const overviewShot = await step('18-overview')

  // ---- Open SPY from Overview, swipe to QQQ, Back restores the list.
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'SPY quote from Overview', screen => textJoin(screen).startsWith('SPY  5D · 15M'))
  await step('19-overview-quote')
  mark = await probeMark()
  await input('down')
  await waitForScreen(mark, 'QQQ quote after overview swipe', screen => textJoin(screen).startsWith('QQQ  5D · 15M'))
  await step('20-overview-next')
  mark = await probeMark()
  await input('double_click')
  const overviewRestored = await waitForScreen(mark, 'Overview restoration', screen =>
    screen.items.length === 4 && screen.items[0].startsWith('SPY'))
  if (JSON.stringify(overviewRestored.items) !== JSON.stringify(overview.items)) {
    throw Error('Overview rows changed across restoration')
  }
  const overviewRestoredShot = await step('21-overview-restored')
  if (overviewRestoredShot.hash !== overviewShot.hash) throw Error('Overview framebuffer changed across restoration')
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'Home after Overview', homeScreen)

  // ---- Time period (1Y = 252 bars), Indicator (SMA 20), and G2 Zoom in verification via Overview → SPY.
  mark = await probeMark()
  await scrollList('down', 2)
  await input('click')
  await waitForScreen(mark, 'Overview for period/zoom check', screen =>
    screen.items.length === 4 && screen.items[0].startsWith('SPY'))
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'SPY quote', screen => textJoin(screen).startsWith('SPY  '), 15000)
  await step('22-spy-quote')
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'SPY quote options', screen =>
    JSON.stringify(screen.items) === JSON.stringify(['Show chart', 'Time period', 'Bar size', 'Add favorite']))
  await step('23-spy-quote-options')
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'SPY 5D chart (130 bars)', screen => screen.images === 4, 15000)
  const spyChart5D = await stepSettled('24-spy-chart-5d', 1000)
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'chart options with Zoom in & Time period', screen =>
    screen.items[0] === 'Zoom in' && screen.items.includes('Time period') && screen.items.includes('Indicator'))
  // Select Indicator (index 3: ['Zoom in', 'Time period', 'Bar size', 'Indicator', 'Show line']) -> SMA 20
  await scrollList('down', 3)
  await input('click')
  await waitForScreen(mark, 'indicator picker', screen =>
    JSON.stringify(screen.items) === JSON.stringify(['Off', 'SMA 20', 'RSI 14', 'Volume']))
  await scrollList('down', 1)
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'SPY 5D chart with SMA 20', screen => screen.images === 4, 15000)
  const spySma5D = await stepSettled('25-spy-sma-5d', 1000)
  if (spySma5D.hash === spyChart5D.hash) throw Error('Enabling SMA 20 did not change G2 chart framebuffer')
  // Tap Zoom in (index 0) on G2 to verify instant 2x zoom in from 130 -> 65 bars!
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'chart options for Zoom in', screen => screen.items[0] === 'Zoom in')
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'SPY SMA 20 zoomed in', screen => screen.images === 4, 15000)
  const spyZoomedIn = await stepSettled('26-spy-sma-zoomed-in', 1000)
  if (spyZoomedIn.hash === spySma5D.hash) throw Error('Zoom in on G2 did not update chart framebuffer')
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'SPY quote after chart back', screen => textJoin(screen).startsWith('SPY  '))
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'Overview after SPY quote back', screen => screen.items[0]?.startsWith('SPY'))
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'Home after period/zoom check', homeScreen)

  // ---- Portfolio stats: Back from Home lands on the paged metrics screen.
  mark = await probeMark()
  await input('double_click')
  const stats1 = await waitForScreen(mark, 'portfolio stats page 1', screen =>
    screen.items.length === 0 && /IBKR ACTIVITY STATEMENT 1\/2/.test(textJoin(screen)))
  const statsOneRows = ['Net liquidation\n25,350.00', 'Daily P&L\n+12.50', 'Unrealized P&L\n+2,100.00',
    'Realized P&L\n+14.00', 'Cash\n3,000.00', 'Buying power\n1,200.00']
  for (const row of statsOneRows) {
    if (![...stats1.texts.values()].includes(row)) throw Error('Stats page 1 is missing row: ' + JSON.stringify(row))
  }
  if (!textJoin(stats1).includes('USD') || !textJoin(stats1).includes('21 positions')) {
    throw Error('Stats title is missing currency/positions')
  }
  await step('27-stats-page1')
  mark = await probeMark()
  await input('down')
  const stats2 = await waitForScreen(mark, 'portfolio stats page 2', screen =>
    screen.items.length === 0 && /IBKR ACTIVITY STATEMENT 2\/2/.test(textJoin(screen)))
  for (const row of ['Available\n56.00', 'Excess liquidity\n1.00', 'Maint. margin\n2.00']) {
    if (![...stats2.texts.values()].includes(row)) throw Error('Stats page 2 is missing row: ' + JSON.stringify(row))
  }
  const stats2shot = await step('28-stats-page2')
  mark = await probeMark()
  await input('up')
  await waitForScreen(mark, 'portfolio stats page 1 restoration', screen =>
    screen.items.length === 0 && /IBKR ACTIVITY STATEMENT 1\/2/.test(textJoin(screen)))

  // ---- Swiping past the last stats page opens Holdings directly.
  mark = await probeMark()
  await input('down')
  await input('down')
  await waitForScreen(mark, 'Holdings via stats swipe', screen =>
    screen.items.length === 20 && screen.items.at(-1) === moreRow && textJoin(screen).includes('HOLDINGS'))
  await step('29-holdings-via-stats-swipe')

  // ---- Back returns to the stats page at its preserved position (page 2).
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'stats restoration after Holdings', screen =>
    screen.items.length === 0 && /IBKR ACTIVITY STATEMENT 2\/2/.test(textJoin(screen)))
  const statsRestoredShot = await step('30-stats-restored')
  if (statsRestoredShot.hash !== stats2shot.hash) throw Error('Stats framebuffer changed across Holdings detour')

  // ---- Back at the root asks for exit confirmation; Back again restores stats.
  mark = await probeMark()
  await input('double_click')
  const exitFromStats = await waitForScreen(mark, 'exit confirmation from stats', screen =>
    JSON.stringify(screen.items) === JSON.stringify(['Cancel', 'Confirm exit']))
  if (!textJoin(exitFromStats).includes('Exit app?')) throw Error('Exit confirmation is missing its prompt')
  await step('31-exit-from-stats')
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'stats restoration after exit cancel', screen =>
    screen.items.length === 0 && /IBKR ACTIVITY STATEMENT 2\/2/.test(textJoin(screen)))

  // ---- Tap on the stats screen opens the Home menu.
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'Home after stats tap', homeScreen)
  await step('32-home-after-stats')

  // ---- Hold is a Home shortcut from deep inside a quote.
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'Holdings before hold', screen =>
    screen.items.length === 20 && textJoin(screen).includes('HOLDINGS'))
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'MSFT quote before hold', screen =>
    textJoin(screen).startsWith('MSFT  5D · 15M') && textJoin(screen).includes('SMA 20'))
  await input('long_press')
  await input('long_press_release')
  await waitForScreen(mark, 'Home restoration after hold', homeScreen)
  const heldHome = await step('33-home-after-hold')
  if (heldHome.hash !== homeShot.hash) throw Error('Home framebuffer changed after hold restoration')

  // ---- Exit cancellation: double-tap Cancel path and explicit Cancel row.
  mark = await probeMark()
  await scrollList('down', 6)
  await input('click')
  const exit1 = await waitForScreen(mark, 'exit confirmation', screen =>
    JSON.stringify(screen.items) === JSON.stringify(['Cancel', 'Confirm exit']))
  if (!textJoin(exit1).includes('Exit app?')) throw Error('Exit confirmation is missing its prompt')
  await step('34-exit-confirmation')
  mark = await probeMark()
  await input('double_click')
  await waitForScreen(mark, 'exit cancellation via double tap', homeScreen)
  const cancelledHome = await step('35-home-after-exit-cancel')
  if (cancelledHome.hash !== homeShot.hash) throw Error('Home framebuffer changed after exit cancellation')

  mark = await probeMark()
  await scrollList('down', 6)
  await input('click')
  await waitForScreen(mark, 'exit confirmation again', screen =>
    JSON.stringify(screen.items) === JSON.stringify(['Cancel', 'Confirm exit']))
  mark = await probeMark()
  await input('click')
  await waitForScreen(mark, 'Home after Cancel row', homeScreen)
  const cancelledRowHome = await step('36-home-after-cancel-row')
  if (cancelledRowHome.hash !== homeShot.hash) throw Error('Home framebuffer changed after Cancel row')

  await expectConsoleClean()
  console.log('Simulator seeded-portfolio paths passed: Home, Holdings paging, holding quotes/chart,')
  console.log('Movers with batch continuation, Overview, quote settings, stats paging, Back/hold/exit restoration.')
  console.log('Glasses captures: ' + artifacts)
} catch (error) {
  console.error(error)
  try {
    console.error('Simulator console:', JSON.stringify(await consoleEntries(), null, 2))
  } catch {}
  const output = simulator.output()
  if (output.trim()) console.error('Simulator output:', output.slice(-4000))
  process.exitCode = 1
} finally {
  simulator.child.kill()
  server.close()
  await browser.close()
}
