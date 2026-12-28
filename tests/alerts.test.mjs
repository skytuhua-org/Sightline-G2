import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { mountAlerts } from '../src/alerts.ts'

const created = Date.now() - 600_000
const stock = { provider: 'stock', symbol: 'NVDA', direction: 'above', target: 100, created }
const apple = { provider: 'stock', symbol: 'AAPL', direction: 'below', target: 101, created }

function quote(url, age = 10) {
  const time = Math.floor(Date.now() / 1000) - age
  const rows = [time - 60, time].map(t => [t, 99, 101, 98, 100])
  const bars = rows.map(([t, open, high, low, close]) => ({
    timestamp: new Date(t * 1000).toISOString(), open, high, low, close
  }))
  return Response.json({ data: { symbol: new URL(url).pathname.split('/')[4], timeframe: '1min', currency: 'USD', bars } })
}

function setup(t, initial, fetchPrice) {
  let saved = JSON.stringify(initial)
  const nodes = {}
  const node = () => ({
    querySelector: selector => nodes[selector] ??= node(),
    append(...children) { this.children = children },
    replaceChildren(...children) { this.children = children },
    setAttribute() {}
  })
  globalThis.document = Object.assign(new EventTarget(), { createElement: node })
  globalThis.window = globalThis
  globalThis.localStorage = {
    getItem: () => saved,
    setItem: (_, value) => { saved = value }
  }
  const fetch = t.mock.method(globalThis, 'fetch', fetchPrice)
  const alerts = []
  const panel = mountAlerts(node(), alert => { alerts.push(alert) })
  t.after(() => panel.destroy())
  function visibility(hidden) {
    document.hidden = hidden
    document.dispatchEvent(new Event('visibilitychange'))
  }
  return { panel, nodes, alerts, fetch, visibility, saved: () => JSON.parse(saved) }
}

test('one request per symbol, inclusive targets fire once and persist before resume', async t => {
  const { alerts, fetch, saved, visibility } = setup(t, [
    stock, stock, { ...stock, target: 102 }, apple, { ...apple, provider: 'kraken', symbol: 'BTC' }, { ...stock, provider: 'ibkr' }, null
  ], async url => quote(url))
  await setImmediate()
  assert.equal(fetch.mock.callCount(), 2)
  assert.deepEqual(alerts.sort((a, b) => a.target - b.target), [
    { provider: 'stock', symbol: 'NVDA', direction: 'above', target: 100, price: 101 },
    { provider: 'stock', symbol: 'AAPL', direction: 'below', target: 101, price: 98 }
  ])
  assert.deepEqual(saved(), [{ ...stock, target: 102 }])
  visibility(true)
  visibility(false)
  await setImmediate()
  assert.equal(alerts.length, 2)
  assert.equal(fetch.mock.callCount(), 3)
})

test('stale, future, failed and interrupted requests keep the alert armed', async t => {
  let age = 300
  const { alerts, visibility, fetch } = setup(t, [stock], async url => {
    if (age === null) throw Error('offline')
    return quote(url, age)
  })
  await setImmediate()
  for (age of [-60, null, 10]) {
    visibility(true)
    visibility(false)
    if (age === 10) visibility(true)
    await setImmediate()
    assert.equal(alerts.length, 0)
  }
  assert.ok(fetch.mock.calls.at(-1).arguments[1].signal.aborted)
  visibility(false)
  await setImmediate()
  assert.equal(alerts.length, 1)
})

test('validates the current chart, decimal input and limit, ignores a removed pending alert', async t => {
  const { panel, nodes, saved, alerts, fetch } = setup(t, [], async url => quote(url, 0))
  const add = value => {
    nodes.input.value = value
    nodes.form.onsubmit(new Event('submit'))
  }
  panel.setSymbol('INVALID/')
  add('100')
  panel.setSymbol('NVDA')
  nodes.select.value = 'below'
  for (const value of ['-1', '0', 'abc', '100,50', '100.5']) add(value)
  assert.equal(saved().length, 1)
  assert.equal(saved()[0].target, 100.5)
  for (let i = 1; i <= 5; i++) add(String(i))
  assert.equal(saved().length, 5)
  nodes.ul.children[0].children[1].onclick()
  await setImmediate()
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(saved().length, 4)
  assert.equal(alerts.length, 0)
})

test('catches intrabar crossings on bars started after alert creation', async t => {
  const { alerts } = setup(t, [{ ...stock, target: 100.75 }], async url => quote(url, 10))
  await setImmediate()
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].price, 101)
})

test('a closed market is asked about once per check, not once per past day', async t => {
  const { fetch } = setup(t, [stock], async () => new Response('', { status: 404 }))
  await setImmediate()
  assert.equal(fetch.mock.callCount(), 1)
})

test('with a Finnhub key, alerts use the live price', async t => {
  const { setKey } = await import('../src/live.ts')
  setKey('alert-key')
  t.after(() => setKey(''))
  const { alerts, fetch } = setup(t, [stock], async () => Response.json({ c: 100.5, pc: 99, t: Math.floor(Date.now() / 1000) }))
  await setImmediate()
  assert.equal(new URL(fetch.mock.calls[0].arguments[0]).hostname, 'finnhub.io')
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].price, 100.5)
})

test('a refused Finnhub request falls back to the public price', async t => {
  const { setKey } = await import('../src/live.ts')
  setKey('refused-key')
  t.after(() => setKey(''))
  const { alerts } = setup(t, [stock], async url =>
    new URL(url).hostname === 'finnhub.io' ? new Response('', { status: 429 }) : quote(url))
  await setImmediate()
  assert.equal(alerts.length, 1)
})
