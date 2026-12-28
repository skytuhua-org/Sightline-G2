import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as drain } from 'node:timers/promises'
import { loadMovers, moversView } from '../src/movers.ts'

const signal = new AbortController().signal
const stock = { symbol: 'AMD', exchange: 'NASDAQ', currency: 'USD', price: 100, quantity: 2 }

function fakeElement(tag) {
  const element = {
    tag,
    children: [],
    attributes: {},
    className: '',
    textContent: '',
    type: '',
    onclick: null,
    append(...nodes) { element.children.push(...nodes) },
    replaceChildren(...nodes) { element.children = [...nodes] },
    setAttribute(name, value) { element.attributes[name] = value }
  }
  if (tag === 'canvas') {
    element.getContext = () => ({
      canvas: element,
      fillRect() {}, fillText() {}, stroke() {}, drawImage() {}, putImageData() {},
      getImageData() { return { data: new Uint8Array(4) } }
    })
    element.toBlob = callback => callback(new Blob(['tile']))
  }
  return element
}

function installDom(t) {
  globalThis.document = { createElement: fakeElement }
  globalThis.window = { setTimeout: () => 0, clearTimeout() {} }
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
  })
}

async function flushView() {
  for (let i = 0; i < 6; i++) await drain()
}

function moversHarness(t) {
  installDom(t)
  const state = { screen: 'movers' }
  const list = fakeElement('div')
  const shown = []
  const pages = []
  const messages = []
  const opened = []
  const view = moversView(list,
    frame => shown.push(frame),
    holding => opened.push(holding),
    (title, choices) => {
      if (state.screen === 'movers') pages.push({ title, choices })
    },
    (title, detail) => {
      if (state.screen === 'movers') messages.push({ title, detail })
    })
  return { list, shown, pages, messages, opened, view, state }
}

function history(symbol, close, day = '2025-05-06') {
  const bars = ['2025-05-02', day].map((date, i) => ({
    timestamp: date + 'T00:00:00Z', open: '95', high: '150', low: '50', close: i ? String(close) : '93'
  }))
  return Response.json({ data: { symbol, currency: 'USD', timeframe: '1day', bars } })
}

test('ranks price changes by magnitude using the last daily close after the period end', async t => {
  const holdings = [stock, { ...stock, symbol: 'BRK B', price: 80 }, { ...stock, symbol: 'NVDA' },
    { ...stock, symbol: 'TSLA' }]
  const request = t.mock.method(globalThis, 'fetch', async url => {
    const symbol = new URL(url).pathname.split('/').at(-2)
    if (symbol === 'AMD') return history(symbol, 105)
    if (symbol === 'BRK.B') return history(symbol, 70)
    if (symbol === 'NVDA') return history(symbol, 150, '2025-05-05')
    throw Error('offline')
  })
  const result = await loadMovers({ period: 'May 1, 2025 - May 5, 2025', holdings }, signal)
  assert.equal(result.since, '2025-05-05')
  assert.deepEqual(result.rows.map(row => row.percent), [-12.5, 5])
  assert.equal(result.rows[0].holding, holdings[1])
  assert.equal(result.rows[0].date, '2025-05-06')
  assert.match(result.note, /2 unavailable/)
  for (const { arguments: [url, options] } of request.mock.calls) {
    assert.equal(new URL(url).searchParams.get('timeframe'), '1day')
    assert.equal(options.signal, signal)
  }
})

test('skips invalid periods, missing prices and unsupported listings before fetching', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => history('AMD', 120))
  for (const period of [undefined, 'unknown', 'February 30, 2025', 'Mayday 5, 2025']) {
    assert.equal((await loadMovers({ period, holdings: [stock] }, signal)).rows.length, 0)
  }
  const holdings = [{ ...stock, price: null }, { ...stock, price: 0 }, { ...stock, currency: 'EUR' },
    { ...stock, exchange: 'LSE' }, { ...stock, exchange: undefined }]
  const result = await loadMovers({ period: 'May 5, 2025', holdings }, signal)
  assert.ok(result.note)
  assert.equal(request.mock.callCount(), 0)
})

test('caps requests at ten distinct symbols and reports partial coverage', async t => {
  const holdings = [stock, stock, ...Array.from({ length: 10 }, (_, i) => ({ ...stock, symbol: 'S' + i }))]
  const request = t.mock.method(globalThis, 'fetch', async url => history(new URL(url).pathname.split('/').at(-2), 100))
  const result = await loadMovers({ period: '2025-05-05', holdings }, signal)
  assert.equal(request.mock.callCount(), 10)
  assert.equal(new Set(result.rows.map(row => row.holding.symbol)).size, 10)
  assert.match(result.note, /10 of 11/)
  const all = await loadMovers({ period: '2025-05-05', holdings }, signal, result)
  assert.equal(request.mock.callCount(), 11)
  assert.equal(all.rows.length, 11)
  assert.equal(all.more, false)
})

test('aborting stops further requests and rejects the result', async t => {
  const controller = new AbortController()
  const request = t.mock.method(globalThis, 'fetch', async () => {
    controller.abort()
    throw controller.signal.reason
  })
  const holdings = [stock, { ...stock, symbol: 'MSFT' }]
  await assert.rejects(loadMovers({ period: 'May 5, 2025', holdings }, controller.signal), { name: 'AbortError' })
  assert.equal(request.mock.callCount(), 1)
})

test('reports a fetch error when every requested symbol fails', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw Error('offline') })
  await assert.rejects(loadMovers({ period: 'May 5, 2025', holdings: [stock] }, signal), /Check your connection/)
})

test('a late movers failure cannot overwrite Home through the unguarded frame channel', async t => {
  const { view, shown, pages, state } = moversHarness(t)
  let rejectFetch
  t.mock.method(globalThis, 'fetch', () => new Promise((_, reject) => { rejectFetch = reject }))
  view.start({ period: 'May 5, 2025', holdings: [stock] })
  await flushView()
  assert.equal(shown.length, 1)
  state.screen = 'home'
  rejectFetch(Error('offline'))
  await flushView()
  assert.equal(shown.length, 1)
  assert.deepEqual(pages, [])
})

test('a late empty movers result cannot overwrite Home through the unguarded frame channel', async t => {
  const { view, shown, pages, state } = moversHarness(t)
  let resolveFetch
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { resolveFetch = resolve }))
  view.start({ period: 'May 5, 2025', holdings: [stock] })
  await flushView()
  assert.equal(shown.length, 1)
  state.screen = 'home'
  resolveFetch(history('AMD', 120, '2025-05-05'))
  await flushView()
  assert.equal(shown.length, 1)
  assert.deepEqual(pages, [])
})

test('a movers failure stays retryable through the guarded native row channel', async t => {
  const { view, shown, pages } = moversHarness(t)
  let rejectFetch
  t.mock.method(globalThis, 'fetch', () => new Promise((_, reject) => { rejectFetch = reject }))
  view.start({ period: 'May 5, 2025', holdings: [stock] })
  await flushView()
  rejectFetch(Error('offline'))
  await flushView()
  assert.equal(shown.length, 1)
  assert.equal(pages.at(-1)?.title, 'Prices unavailable')
  assert.deepEqual(pages.at(-1)?.choices.map(([label]) => label), ['Retry daily prices'])
  pages.at(-1).choices[0][1]()
  await flushView()
  assert.equal(shown.length, 2)
})

test('stopping an in-flight movers load still suppresses its late completion', async t => {
  const { view, shown, pages, list } = moversHarness(t)
  let rejectFetch
  t.mock.method(globalThis, 'fetch', () => new Promise((_, reject) => { rejectFetch = reject }))
  view.start({ period: 'May 5, 2025', holdings: [stock] })
  await flushView()
  assert.equal(shown.length, 1)
  view.stop(false)
  rejectFetch(Error('offline'))
  await flushView()
  assert.equal(shown.length, 1)
  assert.deepEqual(pages, [])
  assert.deepEqual(list.children, [])
})

test('a replacement portfolio invalidates cached movers rows', async t => {
  const { view, pages } = moversHarness(t)
  t.mock.method(globalThis, 'fetch', async url => history(new URL(url).pathname.split('/').at(-2), 120))
  view.start({ period: 'May 5, 2025', holdings: [stock] })
  await flushView()
  assert.match(pages.at(-1)?.choices[0]?.[0] ?? '', /^AMD/)

  view.start({ period: 'May 5, 2025', holdings: [{ ...stock, symbol: 'MSFT' }] })
  await flushView()
  assert.match(pages.at(-1)?.choices[0]?.[0] ?? '', /^MSFT/)
  assert.doesNotMatch(pages.at(-1)?.choices.map(([label]) => label).join('\n'), /^AMD/m)
})

test('loaded movers rows remain browsable while a later batch is loading', async t => {
  const { view, pages, opened } = moversHarness(t)
  const holdings = Array.from({ length: 11 }, (_, index) => ({ ...stock, symbol: 'A' + index }))
  let pending
  t.mock.method(globalThis, 'fetch', url => {
    const symbol = new URL(url).pathname.split('/').at(-2)
    if (symbol === 'A10') return new Promise(resolve => { pending = resolve })
    return Promise.resolve(history(symbol, 120))
  })
  view.start({ period: 'May 5, 2025', holdings })
  await flushView()
  assert.equal(pages.at(-1)?.choices.at(-1)?.[0], 'Check more holdings')

  pages.at(-1).choices.at(-1)[1]()
  await flushView()
  assert.ok(pending)
  view.gesture(1)
  view.gesture('tap')
  assert.equal(opened[0]?.symbol, 'A0')
  pending(history('A10', 120))
  await flushView()
})

test('cached movers rows and progress survive a failed later batch retry', async t => {
  const { view, pages, opened } = moversHarness(t)
  const holdings = Array.from({ length: 11 }, (_, index) => ({ ...stock, symbol: 'A' + index }))
  const counts = Object.create(null)
  let failA10 = false
  t.mock.method(globalThis, 'fetch', async url => {
    const symbol = new URL(url).pathname.split('/').at(-2)
    counts[symbol] = (counts[symbol] ?? 0) + 1
    if (symbol === 'A10' && failA10) throw Error('offline')
    return history(symbol, 120)
  })
  view.start({ period: 'May 5, 2025', holdings })
  await flushView()
  assert.equal(pages.at(-1)?.choices.at(-1)?.[0], 'Check more holdings')

  failA10 = true
  pages.at(-1).choices.at(-1)[1]()
  await flushView()
  const failed = pages.at(-1)
  assert.equal(failed?.title, 'Prices unavailable')
  const failedLabels = failed?.choices.map(([label]) => label) ?? []
  assert.match(failedLabels[0] ?? '', /^A0/)
  assert.ok(failedLabels.includes('Retry daily prices'))
  failed.choices[0][1]()
  assert.equal(opened.at(-1)?.symbol, 'A0')

  failA10 = false
  const retry = failed.choices.find(([label]) => label === 'Retry daily prices')
  retry[1]()
  await flushView()
  assert.equal(counts.A0, 1)
  assert.equal(counts.A10, 2)
  const finishedLabels = pages.at(-1)?.choices.map(([label]) => label) ?? []
  assert.ok(finishedLabels.some(label => label.startsWith('A10')))
  assert.ok(!finishedLabels.includes('Retry daily prices'))
  assert.equal(finishedLabels.filter(label => label.startsWith('A0')).length, 1)
})

test('an empty movers explanation uses the full guarded native message channel', async t => {
  const { view, pages, messages } = moversHarness(t)
  const request = t.mock.method(globalThis, 'fetch', async () => history('AMD', 120))
  view.start({ period: 'May 5, 2025', holdings: [{ ...stock, currency: 'EUR' }] })
  await flushView()
  assert.equal(request.mock.callCount(), 0)
  assert.deepEqual(pages, [])
  assert.equal(messages.at(-1)?.title, 'No movers')
  assert.equal(messages.at(-1)?.detail, 'No US stocks with a statement price.')
})

test('pausing movers aborts in-flight work without wiping content and restart resumes loading', async t => {
  const { view, list } = moversHarness(t)
  const portfolio = { period: 'May 5, 2025', holdings: [stock] }
  const signals = []
  const pending = []
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise((resolve, reject) => {
    signals.push(options.signal)
    pending.push(resolve)
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
  }))
  view.start(portfolio)
  await flushView()
  assert.equal(list.textContent, 'Checking daily prices…')
  assert.equal(signals.length, 1)

  view.pause()
  assert.equal(signals[0].aborted, true)
  assert.equal(list.textContent, 'Checking daily prices…', 'pause must not wipe phone content')
  await flushView()

  view.start(portfolio)
  await flushView()
  assert.equal(signals.length, 2, 'visible restart resumes the interrupted load')
  pending[1](history('AMD', 120))
  await flushView()
  const rendered = [...list.children]
  view.pause()
  view.start(portfolio)
  await flushView()
  assert.deepEqual(list.children, rendered, 'resume with unchanged cached rows must not rebuild phone DOM')
})

test('movers resumes a later batch that was interrupted by hiding the phone', async t => {
  const { view, list, pages } = moversHarness(t)
  const portfolio = { period: 'May 5, 2025', holdings: Array.from({ length: 11 }, (_, i) => ({ ...stock, symbol: 'A' + i })) }
  t.mock.method(globalThis, 'fetch', (url, { signal }) => {
    const symbol = new URL(url).pathname.split('/').at(-2)
    if (symbol !== 'A10') return Promise.resolve(history(symbol, 120))
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  })
  view.start(portfolio)
  await flushView()
  pages.at(-1).choices.at(-1)[1]()
  await flushView()
  assert.equal(list.textContent, 'Checking daily prices…')
  view.pause()
  await flushView()
  const drawn = pages.length
  view.start(portfolio)
  await flushView()
  assert.equal(pages.length, drawn + 1, 'the rows and the retry button come back')
})

test('a stock that failed once is checked again with the next batch', async t => {
  const holdings = Array.from({ length: 12 }, (_, i) => ({ ...stock, symbol: 'B' + i }))
  let failing = true
  t.mock.method(globalThis, 'fetch', async url => {
    const symbol = new URL(url).pathname.split('/').at(-2)
    if (failing && symbol === 'B1') return new Response('', { status: 429 })
    return history(symbol, 110)
  })
  const portfolio = { period: 'May 5, 2025', holdings }
  const first = await loadMovers(portfolio, signal)
  assert.equal(first.rows.length, 9)
  assert.equal(first.more, true)
  failing = false
  const second = await loadMovers(portfolio, signal, first)
  assert.equal(second.rows.length, 12)
  assert.equal(second.more, false)
})

test('a typed-in purchase price is not used as the starting market price', async t => {
  const bought = { symbol: 'AAPL', usListing: true, currency: 'USD', quantity: 1, price: 50, average: 50, value: 50, unrealized: 0 }
  t.mock.method(globalThis, 'fetch', async url => history(new URL(url).pathname.split('/').at(-2), 102.3))
  for (const broker of ['manual', 'ibkr']) {
    const { rows } = await loadMovers({ period: 'May 5, 2025', source: { broker }, holdings: [bought] }, signal)
    assert.equal(rows[0].price, 93, 'the last close on or before the start date')
    assert.equal(Math.round(rows[0].percent), 10)
  }
})

test('a stock the feed never covers does not leave Movers asking to retry', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    const symbol = new URL(url).pathname.split('/').at(-2)
    return symbol === 'NOPE' ? new Response('', { status: 404 }) : history(symbol, 110)
  })
  const portfolio = { period: 'May 5, 2025', holdings: ['AMD', 'NOPE'].map(symbol => ({ ...stock, symbol })) }
  const first = await loadMovers(portfolio, signal)
  const second = await loadMovers(portfolio, signal, first)
  assert.equal(second.rows.length, 1)
  assert.equal(second.more, false)
})
