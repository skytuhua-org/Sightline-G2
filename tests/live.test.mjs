import test from 'node:test'
import assert from 'node:assert/strict'
import { estimate, readPrice, fresh, enabled, setKey, watch } from '../src/live.ts'
const now = 1800000000000
const row = { symbol: 'AAPL', exchange: 'NASDAQ', currency: 'USD', quantity: 4.5,
  price: 230, average: 210, value: 1035, unrealized: 90 }
const report = { currency: 'USD', holdings: [row], cash: 1500, net: 12345, realized: 125 }
const price = readPrice({ c: 240, pc: 236, t: now / 1000 }, now)
const prices = new Map([['AAPL', price]])

test('reprice a fractional position against report mark and previous close independently', () => {
  const view = estimate(report, prices, now)
  assert.equal(view.net, 12390)
  assert.equal(view.daily, 18)
  assert.equal(view.unrealized, 135)
  assert.equal(view.holdings[0].value, 1080)
  assert.equal(view.realized, 125)
  assert.equal(view.cash, 1500)
  assert.equal(report.holdings[0].price, 230)
  assert.deepEqual(estimate(report, prices, now), view)
})

test('short positions use signed quantity, including when previous close is missing', () => {
  const short = { ...row, quantity: -2, unrealized: null, value: -460 }
  const view = estimate({ ...report, holdings: [short] }, new Map([['AAPL', { ...price, previous: null }]]), now)
  assert.equal(view.daily, null)
  assert.equal(view.net, 12325)
  assert.equal(view.unrealized, -60)
})

test('partial, foreign and stale quotes cannot produce portfolio estimates', () => {
  for (const view of [
    estimate(report, prices, now + 120001),
    estimate({ ...report, currency: 'EUR' }, prices, now),
    estimate({ ...report, holdings: [row, { ...row, assetClass: 'OPT' }] }, prices, now)
  ]) {
    assert.equal(view.net, null)
    assert.equal(view.daily, null)
    assert.equal(view.unrealized, null)
    assert.equal(view.coverage.complete, false)
  }
  assert.equal(fresh(price, now + 120001), false)
  for (const c of [0, -1, '240', Infinity]) assert.equal(readPrice({ c, t: now / 1000 }, now), undefined)
  assert.equal(readPrice({ c: 1, t: now / 1000 + 10 }, now), undefined)
})

test('cash-only zero-holding USD portfolios can have complete estimated net', () => {
  const empty = { ...report, holdings: [], cash: 1500, net: 1500 }
  const view = estimate(empty, new Map(), now)
  assert.equal(view.coverage.count, 0)
  assert.equal(view.coverage.complete, true)
  assert.equal(view.net, 1500)
  assert.equal(view.daily, 0)
  assert.equal(view.unrealized, 0)

  const foreign = estimate({ ...empty, currency: 'EUR' }, new Map(), now)
  assert.equal(foreign.coverage.complete, false)
  assert.equal(foreign.net, null)
})

test('Finnhub unauthorized response clears the key and prevents watch restart spam', async t => {
  const browser = fakeBrowser(t)
  setKey('bad-key')
  t.after(() => setKey(''))
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }))
  const statuses = []
  watch(['AAPL'], (prices, status) => statuses.push(status))
  assert.equal(browser.runTimeout(), true)
  await flush()
  const first = fetch.mock.callCount()
  assert.equal(first, 1)

  watch(['AAPL'], () => {})
  const respawned = browser.runTimeout()
  if (respawned) await flush()
  assert.equal(fetch.mock.callCount(), first)
  assert.equal(enabled(), false)
  assert.equal(respawned, false)
  assert.match(statuses.at(-1), /Check your Finnhub API key/)
})

test('Finnhub rate limits keep the key and preserve retry backoff', async t => {
  const browser = fakeBrowser(t)
  setKey('rate-key')
  t.after(() => setKey(''))
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {
    status: 429, headers: { 'Retry-After': '61' }
  }))
  watch(['AAPL'], () => {})
  assert.equal(browser.runTimeout(), true)
  await flush()
  assert.equal(enabled(), true)
  assert.ok(browser.timeoutDelays().some(delay => delay >= 60000),
    'expected a retry delayed by at least 60 seconds, got ' + browser.timeoutDelays().join(','))
})

test('REST polling stops once every symbol is seeded and the stream is open', async t => {
  const browser = fakeBrowser(t)
  setKey('stream-key')
  t.after(() => setKey(''))
  const fetch = t.mock.method(globalThis, 'fetch', async () => quoteResponse())
  watch(['AAPL', 'MSFT'], () => {})
  const socket = browser.sockets[0]
  assert.ok(socket, 'a websocket is created')
  socket.readyState = 1
  socket.onopen()
  assert.equal(browser.runTimeout(), true)
  await flushes()
  assert.equal(fetch.mock.callCount(), 1, 'first symbol seeded')
  assert.equal(browser.runTimeout(), true)
  await flushes()
  assert.equal(fetch.mock.callCount(), 2, 'second symbol seeded')
  assert.equal(browser.runTimeout(), false, 'no further REST poll is scheduled while streaming seeded data')
  assert.equal(browser.pendingTimeouts(), 0)
})

test('REST polling continues while streaming if a quote has no previous close', async t => {
  const browser = fakeBrowser(t)
  setKey('unseeded-key')
  t.after(() => setKey(''))
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify({ c: 100, t: Math.floor(Date.now() / 1000) }), { status: 200 }
  ))
  watch(['AAPL'], () => {})
  const socket = browser.sockets[0]
  socket.readyState = 1
  socket.onopen()
  assert.equal(browser.runTimeout(), true)
  await flushes()
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(browser.runTimeout(), true, 'a symbol without previous close still needs REST seeding')
  await flushes()
  assert.equal(fetch.mock.callCount(), 2)
})

test('losing the stream resumes REST fallback polling even after seeding completed', async t => {
  const browser = fakeBrowser(t)
  setKey('fallback-key')
  t.after(() => setKey(''))
  const fetch = t.mock.method(globalThis, 'fetch', async () => quoteResponse())
  watch(['AAPL', 'MSFT'], () => {})
  const socket = browser.sockets[0]
  socket.readyState = 1
  socket.onopen()
  browser.runTimeout()
  await flushes()
  browser.runTimeout()
  await flushes()
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(browser.runTimeout(), false, 'polling is suspended while streaming')
  socket.readyState = 3
  socket.onclose()
  assert.equal(browser.runTimeout(), true, 'a fallback poll is scheduled when the stream drops')
  await flushes()
  assert.equal(fetch.mock.callCount(), 3, 'REST polling resumes as a fallback')
})

test('a changed symbol list is re-seeded before REST polling can stop', async t => {
  const browser = fakeBrowser(t)
  setKey('changed-list-key')
  t.after(() => setKey(''))
  const fetch = t.mock.method(globalThis, 'fetch', async () => quoteResponse())
  watch(['AAPL'], () => {})
  const first = browser.sockets[0]
  first.readyState = 1
  first.onopen()
  browser.runTimeout()
  await flushes()
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(browser.runTimeout(), false, 'the first one-symbol watch is seeded')

  watch(['AAPL', 'MSFT'], () => {})
  const second = browser.sockets[1]
  assert.ok(second, 'the replacement watch opens a replacement stream')
  second.readyState = 1
  second.onopen()
  assert.equal(browser.runTimeout(), true, 'the changed list seeds again')
  await flushes()
  assert.equal(browser.runTimeout(), true, 'the added symbol is seeded')
  await flushes()
  assert.equal(fetch.mock.callCount(), 3)
  assert.equal(browser.runTimeout(), false, 'polling stops only after the replacement list is seeded')
})

test('a REST previous close merges into a newer streamed trade price', async t => {
  const browser = fakeBrowser(t)
  setKey('merge-key')
  t.after(() => setKey(''))
  t.mock.method(globalThis, 'fetch', async () => quoteResponse())
  let latest = new Map()
  watch(['AAPL'], prices => { latest = prices })
  const socket = browser.sockets[0]
  socket.readyState = 1
  socket.onopen()
  const tradeTime = Math.floor(Date.now() / 1000) * 1000 + 1
  socket.onmessage({ data: JSON.stringify({ type: 'trade', data: [{ s: 'AAPL', p: 101, t: tradeTime }] }) })
  assert.equal(browser.runTimeout(), true)
  await flushes()
  assert.equal(browser.runInterval(), true)
  assert.equal(latest.get('AAPL').last, 101, 'the newer streamed trade price is preserved')
  assert.equal(latest.get('AAPL').previous, 99, 'the REST previous close is merged in')
})

test('a replacement Finnhub key does not inherit the previous key rate-limit backoff', async t => {
  const browser = fakeBrowser(t)
  setKey('limited-key')
  t.after(() => setKey(''))
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {
    status: 429, headers: { 'Retry-After': '61' }
  }))
  watch(['AAPL'], () => {})
  assert.equal(browser.runTimeout(), true)
  await flushes()
  assert.ok(browser.timeoutDelays().some(delay => delay >= 60000), 'the original key is backed off')

  setKey('replacement-key')
  watch(['MSFT'], () => {})
  assert.deepEqual(browser.timeoutDelays(), [0], 'the replacement key starts without the old key backoff')
})

test('invalid REST quotes never count as seeded while the stream is open', async t => {
  const browser = fakeBrowser(t)
  setKey('invalid-quote-key')
  t.after(() => setKey(''))
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify({ c: 0, pc: 99, t: Math.floor(Date.now() / 1000) }), { status: 200 }
  ))
  watch(['AAPL'], () => {})
  const socket = browser.sockets[0]
  socket.readyState = 1
  socket.onopen()
  assert.equal(browser.runTimeout(), true)
  await flushes()
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(browser.pendingTimeouts(), 1, 'an invalid quote must not stop REST seeding')
  assert.equal(browser.timeoutDelays().includes(60000), true, 'unseeded streaming polls use the 60 second cycle')
  assert.equal(browser.runTimeout(), true)
  await flushes()
  assert.equal(fetch.mock.callCount(), 2)
})

test('polling stops again after the stream reconnects with all symbols seeded', async t => {
  const browser = fakeBrowser(t)
  setKey('reconnect-key')
  t.after(() => setKey(''))
  const fetch = t.mock.method(globalThis, 'fetch', async () => quoteResponse())
  watch(['AAPL', 'MSFT'], () => {})
  const first = browser.sockets[0]
  first.readyState = 1
  first.onopen()
  browser.runTimeout()
  await flushes()
  browser.runTimeout()
  await flushes()
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(browser.runTimeout(), false, 'polling stops after initial seeding')

  first.readyState = 3
  first.onclose()
  assert.equal(browser.runTimeout(), true, 'fallback poll runs after disconnect')
  await flushes()
  assert.equal(fetch.mock.callCount(), 3)
  assert.equal(browser.runTimeout(), true, 'reconnect timer runs')
  const second = browser.sockets[1]
  assert.ok(second, 'a replacement websocket is created')
  second.readyState = 1
  second.onopen()
  assert.equal(browser.runTimeout(), true, 'the already-scheduled fallback timer is consumed')
  await flushes()
  assert.equal(fetch.mock.callCount(), 3, 'the seeded open stream does not poll again')
  assert.equal(browser.runTimeout(), false, 'no further polling is scheduled after reconnect')
})

test('a closed stream while hidden schedules no reconnect or poll work until visible', async t => {
  const browser = fakeBrowser(t)
  const doc = fakeDocument(t)
  setKey('hidden-key')
  t.after(() => setKey(''))
  t.mock.method(globalThis, 'fetch', async () => quoteResponse())
  watch(['AAPL'], () => {})
  assert.equal(browser.intervalCount(), 1, 'paint tick runs while visible')
  assert.equal(browser.pendingTimeouts(), 1, 'initial poll scheduled')
  doc.hidden = true
  doc.visibilitychange()
  assert.equal(browser.pendingTimeouts(), 0, 'poll timers are cleared while hidden')
  assert.equal(browser.intervalCount(), 0, 'paint tick stops while hidden')
  const socket = browser.sockets[0]
  assert.equal(socket.readyState, 3, 'hiding closes the Finnhub websocket')
  socket.onclose()
  assert.equal(browser.pendingTimeouts(), 0, 'no reconnect or fallback poll is scheduled while hidden')
  assert.equal(browser.sockets.length, 1, 'no new websocket is opened while hidden')
  doc.hidden = false
  doc.visibilitychange()
  assert.equal(browser.intervalCount(), 1, 'paint tick resumes when visible')
  assert.ok(browser.pendingTimeouts() > 0, 'polling resumes when visible')
  assert.equal(browser.sockets.length, 2, 'the stream reconnects when visible')
})

test('an in-flight poll interrupted by hiding never reschedules or seeds while hidden', async t => {
  const browser = fakeBrowser(t)
  const doc = fakeDocument(t)
  setKey('inflight-key')
  t.after(() => setKey(''))
  let releaseFetch
  const fetch = t.mock.method(globalThis, 'fetch', () => new Promise(resolve => {
    releaseFetch = () => resolve(quoteResponse())
  }))
  watch(['AAPL'], () => {})
  assert.equal(browser.runTimeout(), true, 'the initial poll starts')
  await flushes()
  assert.equal(fetch.mock.callCount(), 1)
  doc.hidden = true
  doc.visibilitychange()
  releaseFetch()
  await flushes()
  assert.equal(browser.pendingTimeouts(), 0, 'the interrupted poll does not reschedule while hidden')
  assert.equal(browser.runTimeout(), false)
  doc.hidden = false
  doc.visibilitychange()
  assert.equal(browser.runTimeout(), true, 'a fresh poll is scheduled on resume')
  await flushes()
  assert.equal(fetch.mock.callCount(), 2)
})

test('a watch started while hidden defers all stream, poll and paint work until visible', async t => {
  const browser = fakeBrowser(t)
  const doc = fakeDocument(t)
  doc.hidden = true
  setKey('deferred-key')
  t.after(() => setKey(''))
  const fetch = t.mock.method(globalThis, 'fetch', async () => quoteResponse())
  watch(['AAPL'], () => {})
  assert.equal(browser.sockets.length, 0, 'no websocket while hidden')
  assert.equal(browser.pendingTimeouts(), 0, 'no poll timer while hidden')
  assert.equal(browser.intervalCount(), 0, 'no paint tick while hidden')
  doc.hidden = false
  doc.visibilitychange()
  assert.equal(browser.sockets.length, 1, 'stream starts when visible')
  assert.equal(browser.intervalCount(), 1, 'paint tick starts when visible')
  assert.equal(browser.runTimeout(), true, 'poll starts when visible')
  await flushes()
  assert.equal(fetch.mock.callCount(), 1)
})

function quoteResponse() {
  return new Response(JSON.stringify({ c: 100, pc: 99, t: Math.floor(Date.now() / 1000) }), { status: 200 })
}

async function flushes() {
  for (let i = 0; i < 10; i++) await flush()
}

function fakeDocument(t) {
  const listeners = []
  const doc = {
    hidden: false,
    addEventListener(type, fn) { if (type === 'visibilitychange') listeners.push(fn) },
    removeEventListener(type, fn) {
      if (type !== 'visibilitychange') return
      const index = listeners.indexOf(fn)
      if (index >= 0) listeners.splice(index, 1)
    },
    visibilitychange() { for (const fn of [...listeners]) fn() }
  }
  const original = globalThis.document
  globalThis.document = doc
  t.after(() => {
    if (original === undefined) delete globalThis.document
    else globalThis.document = original
  })
  return doc
}

function flush() {
  return new Promise(resolve => setImmediate(resolve))
}

function fakeBrowser(t) {
  let nextId = 0
  const timeouts = new Map()
  const intervals = new Map()
  const original = {
    window: globalThis.window,
    webSocket: globalThis.WebSocket,
    clearTimeout: globalThis.clearTimeout,
    clearInterval: globalThis.clearInterval
  }
  const setTimeoutFake = (callback, ms = 0) => {
    const id = ++nextId
    timeouts.set(id, { callback, ms })
    return id
  }
  const setIntervalFake = (callback, ms = 0) => {
    const id = ++nextId
    intervals.set(id, { callback, ms })
    return id
  }
  const clearTimeoutFake = id => {
    if (!timeouts.delete(id)) original.clearTimeout(id)
  }
  const clearIntervalFake = id => {
    if (!intervals.delete(id)) original.clearInterval(id)
  }
  const sockets = []
  class Socket {
    constructor(url) {
      this.url = url
      this.readyState = 0
      sockets.push(this)
    }
    send() {}
    close() { this.readyState = 3 }
  }
  globalThis.window = {
    setTimeout: setTimeoutFake, setInterval: setIntervalFake,
    clearTimeout: clearTimeoutFake, clearInterval: clearIntervalFake
  }
  globalThis.WebSocket = Socket
  globalThis.clearTimeout = clearTimeoutFake
  globalThis.clearInterval = clearIntervalFake
  t.after(() => {
    if (original.window === undefined) delete globalThis.window
    else globalThis.window = original.window
    if (original.webSocket === undefined) delete globalThis.WebSocket
    else globalThis.WebSocket = original.webSocket
    globalThis.clearTimeout = original.clearTimeout
    globalThis.clearInterval = original.clearInterval
  })
  return {
    sockets,
    timeoutDelays: () => [...timeouts.values()].map(timer => timer.ms),
    pendingTimeouts: () => timeouts.size,
    intervalCount: () => intervals.size,
    runInterval() {
      const next = intervals.entries().next().value
      if (!next) return false
      next[1].callback()
      return true
    },
    runTimeout() {
      const next = timeouts.entries().next().value
      if (!next) return false
      timeouts.delete(next[0])
      next[1].callback()
      return true
    }
  }
}

// Wednesday 23 Dec 2026, 15:59 New York. Seventeen hours later is Thursday 08:59, before the open.
const lateWednesday = Date.UTC(2026, 11, 23, 20, 59)
const earlyThursday = lateWednesday + 17 * 3_600_000

test('yesterday\'s previous close is dropped on the first trade of a new day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: lateWednesday })
  const browser = fakeBrowser(t)
  setKey('overnight-key')
  t.after(() => setKey(''))
  // Before the open Finnhub still describes Wednesday: close 110, and Tuesday's close 100.
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ c: 110, pc: 100, t: lateWednesday / 1000 }))
  let latest = new Map()
  watch(['AAPL'], prices => { latest = prices })
  const socket = browser.sockets[0]
  socket.readyState = 1
  socket.onopen()
  browser.runTimeout()
  await flushes()
  browser.runInterval()
  assert.equal(latest.get('AAPL').previous, 100)

  t.mock.timers.setTime(earlyThursday)
  socket.onmessage({ data: JSON.stringify({ type: 'trade', data: [{ s: 'AAPL', p: 111, t: earlyThursday }] }) })
  browser.runInterval()
  assert.equal(latest.get('AAPL').last, 111)
  assert.equal(latest.get('AAPL').previous, null, 'unknown until it is read again')
  assert.equal(browser.runTimeout(), true, 'the previous close is requested again')
  await flushes()
  browser.runInterval()
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(latest.get('AAPL').last, 111)
  assert.equal(latest.get('AAPL').previous, 110, 'the last session\'s price is today\'s previous close')
})

test('while streaming, only symbols without a previous close are requested', async t => {
  const browser = fakeBrowser(t)
  setKey('one-missing-key')
  t.after(() => setKey(''))
  const asked = []
  t.mock.method(globalThis, 'fetch', async url => {
    const symbol = new URL(url).searchParams.get('symbol')
    asked.push(symbol)
    return symbol === 'MSFT' ? Response.json({ c: 0, pc: 0, t: 0 }) : quoteResponse()
  })
  watch(['AAPL', 'MSFT', 'NVDA'], () => {})
  browser.sockets[0].readyState = 1
  browser.sockets[0].onopen()
  for (let i = 0; i < 5; i++) {
    browser.runTimeout()
    await flushes()
  }
  assert.deepEqual(asked, ['AAPL', 'MSFT', 'NVDA', 'MSFT', 'MSFT'])
  assert.ok(browser.timeoutDelays().at(-1) >= 59_000, 'once a minute, not every few seconds')
})

test('a symbol the key does not cover does not stop the others', async t => {
  const browser = fakeBrowser(t)
  setKey('partial-key')
  t.after(() => setKey(''))
  t.mock.method(globalThis, 'fetch', async url =>
    new URL(url).searchParams.get('symbol') === 'AAPL' ? new Response(null, { status: 403 }) : quoteResponse())
  let latest = new Map()
  watch(['AAPL', 'MSFT'], prices => { latest = prices })
  browser.runTimeout()
  await flushes()
  browser.runTimeout()
  await flushes()
  browser.runInterval()
  assert.equal(enabled(), true)
  assert.equal(latest.get('MSFT').last, 100)
})

for (const [kind, reply] of [['offline', async () => { throw Error('offline') }], ['server error', async () => new Response('', { status: 500 })]])
test('failed requests back off up to a minute: ' + kind, async t => {
  const browser = fakeBrowser(t)
  setKey(kind)
  t.after(() => setKey(''))
  t.mock.method(globalThis, 'fetch', reply)
  watch(['AAPL', 'MSFT'], () => {})
  const delays = []
  for (let i = 0; i < 8; i++) {
    browser.runTimeout()
    await flushes()
    delays.push(browser.timeoutDelays().at(-1))
  }
  assert.ok(delays[1] > delays[0])
  assert.equal(delays.at(-1), 60_000)
})
