import test from 'node:test'
import assert from 'node:assert/strict'
import { dailyQuote, overviewSymbols } from '../src/overview.ts'

test('overview shows unique benchmarks and largest eligible USD holdings', () => {
  const holdings = [
    ['QQQ', 9900], ['AAPL', 550], ['SPY', 20], ['MSFT', -1100], ['TSLA', 10], ['AAPL', 550]
  ].map(([symbol, value]) => ({ symbol, value, currency: 'USD', exchange: 'NASDAQ' }))
  holdings.push({ symbol: 'SAP', value: 15000, currency: 'EUR', exchange: 'IBIS' })
  assert.deepEqual(overviewSymbols(holdings), ['SPY', 'QQQ', 'MSFT', 'AAPL'])
  assert.deepEqual(overviewSymbols([]), ['SPY', 'QQQ'])
})

test('daily move is measured against the prior close', () => {
  const quote = dailyQuote([{ close: 150 }, { close: 200 }, { open: 195, close: 190 }])
  assert.equal(quote.change, '-5.00%')
  assert.equal(quote.close, '$190.00')
})


test('overview pause is non-destructive and restart can reuse valid cached rows', async t => {
  const created = []
  const timers = new Map()
  let nextTimer = 0
  globalThis.document = {
    createElement(tag) {
      const element = {
        tag,
        children: [],
        className: '',
        textContent: '',
        onclick: null,
        append(...nodes) { element.children.push(...nodes) },
        replaceChildren(...nodes) { element.children = [...nodes] },
        setAttribute() {}
      }
      if (tag === 'canvas') element.getContext = () => ({ canvas: element, lineWidth: 0, strokeStyle: '', lineJoin: '', fillStyle: '', font: '', textAlign: '', textBaseline: '', beginPath() {}, lineTo() {}, stroke() {}, fillRect() {}, fillText() {} })
      created.push(element)
      return element
    }
  }
  globalThis.window = {
    setTimeout(callback, ms) { const id = ++nextTimer; timers.set(id, { callback, ms }); return id },
    clearTimeout(id) { timers.delete(id) }
  }
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
  })
  const now = Math.floor(Date.now() / 1000)
  t.mock.method(globalThis, 'fetch', async input => Response.json({
    data: {
      currency: 'USD', symbol: new URL(input).pathname.split('/').at(-2), timeframe: '1day',
      bars: [
        { timestamp: new Date((now - 86400) * 1000).toISOString(), open: '99', high: '101', low: '98', close: '100' },
        { timestamp: new Date(now * 1000).toISOString(), open: '100', high: '103', low: '99', close: '102' }
      ]
    }
  }))
  const { marketOverview } = await import('../src/overview.ts')
  const list = {
    children: [],
    textContent: '',
    replaceChildren(...nodes) { this.children = [...nodes] }
  }
  const shownRows = []
  const view = marketOverview(list, () => {}, () => {}, rows => shownRows.push(rows))
  view.start([])
  for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(list.children.length, 2)
  const rendered = [...list.children]
  assert.equal(typeof view.pause, 'function')
  view.pause()
  assert.deepEqual(list.children, rendered)
  view.start([])
  for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(list.children, rendered)
  assert.equal(shownRows.length >= 1, true)
  view.stop()
})

test('a move that rounds to zero has no sign', () => {
  assert.equal(dailyQuote([{ close: 740.08 }, { close: 740.05 }]).change, '0.00%')
  assert.equal(dailyQuote([{ close: 740.05 }, { close: 740.08 }]).change, '0.00%')
})
