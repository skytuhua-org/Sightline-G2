import { test } from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { hasUSChart } from '../src/statement.ts'
import { holdingBasis } from '../src/basis.ts'

const contract = { isUS: true, exchange: 'NASDAQ', conid: 265598 }
const listings = { AAPL: [{ assetClass: 'STK', contracts: [
  { isUS: false, exchange: 'MEXI', conid: 38708077 }, contract
] }] }
const minute = 60000
const start = Date.UTC(2024, 6, 5, 13, 30)
const row = n => ({ t: start + minute * n, o: 101, h: 104, l: 100, c: 102 })
const history = { symbol: 'AAPL', data: [row(0), row(1)], mdAvailability: 'RpB' }

let instance = 0
async function provider(t, ...responses) {
  // Isolate rate windows and resolved contracts across tests.
  const api = await import('../ibkr.mjs?test=' + ++instance)
  const calls = []
  t.mock.method(https, 'get', options => {
    calls.push(options)
    const request = new EventEmitter()
    const reply = responses.shift()
    queueMicrotask(() => {
      if (reply instanceof Error) return request.emit('error', reply)
      const body = typeof reply === 'string' ? reply : JSON.stringify(reply ?? {})
      const response = Readable.from([Buffer.from(body)])
      response.statusCode = reply?.http ?? 200
      request.emit('response', response)
    })
    return request
  })
  return { ...api, calls }
}

test('allows only supported tickers and numeric intervals before any requests', async t => {
  const { ibkrHistory, ibkrSymbols, calls } = await provider(t)
  for (const symbol of ['AAPL', 'MSFT', 'NVDA', 'SPY']) assert.ok(ibkrSymbols.includes(symbol))
  for (const symbol of ['AAPL,SPY', 'AAPL&conid=1', 'aapl', '__proto__', ['AAPL'], null]) {
    await assert.rejects(ibkrHistory(symbol, 1), /Unsupported/)
  }
  for (const minutes of ['1', 0, 2, NaN, Infinity, null]) {
    await assert.rejects(ibkrHistory('AAPL', minutes), /Unsupported/)
  }
  assert.equal(calls.length, 0)
})

const stock = {
  acctId: 'DU111111', ticker: 'AMD', assetClass: 'STK', position: 2.5, conid: 100,
  mktPrice: 105, mktValue: 262.5, avgPrice: 100, unrealizedPnl: 12.5, realizedPnl: 0
}
const accountList = [{ accountId: stock.acctId, currency: 'USD', accountTitle: 'Private name' },
  { accountId: 'DU222222', currency: 'CAD' }]

test('portfolio scopes P&L, masks IDs and uses exact stock contract for history', async t => {
  const { ibkrPortfolio, ibkrHistory, calls } = await provider(t,
    accountList, { netliquidation: { amount: 10000 }, buyingpower: { amount: 3000 } },
    { BASE: { realizedpnl: 0, cashbalance: 321 } },
    { upnl: { 'DU222222.Core': { dpl: 999 }, 'DU111111.Core': { dpl: -13, upl: 12.5 } } },
    [stock], { ...history, symbol: 'AMD' })
  const snapshot = await ibkrPortfolio()
  assert.equal(snapshot.net, 10000)
  assert.equal(snapshot.daily, -13)
  assert.equal(snapshot.realized, 0)
  assert.equal(snapshot.unrealized, 12.5)
  assert.equal(snapshot.available, null)
  assert.equal(snapshot.holdings[0].quantity, 2.5)
  assert.doesNotMatch(JSON.stringify(snapshot), /DU111111|DU222222|Private name/)
  assert.equal(await ibkrPortfolio(snapshot.selected), snapshot)
  assert.equal(calls[0].path, '/v1/api/portfolio/accounts')
  assert.equal(calls[4].path, '/v1/api/portfolio/DU111111/positions/0')
  const chart = await ibkrHistory('AMD', 15, stock.conid)
  assert.equal(chart.bars.length, 2)
  assert.match(calls[5].path, /history\?conid=100&/)
})

test('an option premium never becomes a stock chart average', async t => {
  const option = { ...stock, ticker: 'SPY', assetClass: 'OPT', listingExchange: 'AMEX',
    currency: 'USD', avgPrice: undefined, multiplier: 100, avgCost: 5801.0401 }
  const { ibkrPortfolio } = await provider(t, accountList, {}, {},
    { upnl: { 'DU111111.Core': { dpl: 0 } } }, [option, { ...option, avgPrice: 58.010401 }])
  const { holdings } = await ibkrPortfolio()
  assert.equal(holdings[0].average, null)
  assert.equal(holdings[1].average, 58.010401)
  for (const holding of holdings) {
    assert.equal(holding.contractId, null)
    assert.equal(hasUSChart(holding), false)
    assert.equal(holdingBasis(holding, 'stock'), undefined)
    assert.equal(holdingBasis(holding, 'ibkr'), undefined)
  }
})

test('missing optional account data stays unavailable and secondary accounts stay isolated', async t => {
  const { ibkrPortfolio } = await provider(t, accountList, {}, { http: 403 },
    { upnl: { 'DU222222.Core': { dpl: 999 } } }, [])
  const snapshot = await ibkrPortfolio()
  assert.equal(snapshot.daily, null)
  assert.equal(snapshot.realized, null)
  assert.deepEqual(snapshot.holdings, [])
})

test('portfolio rejects positions returned for a different account', async t => {
  const { ibkrPortfolio } = await provider(t, accountList, {}, {}, {}, [{ ...stock, acctId: 'DU222222' }])
  await assert.rejects(ibkrPortfolio(), /Invalid IBKR/)
})

test('retries initial empty P&L, handles missing amounts and pages through positions', async t => {
  const { ibkrPortfolio, calls } = await provider(t, accountList,
    { netliquidation: { amount: 0, isNull: true }, buyingpower: { amount: 0, isNull: true } },
    { BASE: { unrealizedpnl: 45 } }, { upnl: [] }, Array(100).fill(stock),
    { upnl: { 'DU111111.Core': { dpl: 33, nl: 900, upl: 1.79e308 } } }, [stock])
  const portfolio = await ibkrPortfolio()
  assert.equal(portfolio.daily, 33)
  assert.equal(portfolio.net, 900)
  assert.equal(portfolio.unrealized, 45)
  assert.equal(portfolio.buyingPower, null)
  assert.equal(portfolio.holdings.length, 101)
  assert.match(calls[6].path, /positions\/1$/)
})

test('switching accounts shares paced endpoints and isolates balances', async t => {
  const { ibkrPortfolio, calls } = await provider(t, accountList, {}, {},
    { upnl: { 'DU111111.Core': { dpl: 27 } } }, [stock],
    { netliquidation: { amount: 600 } }, {}, [])
  const first = await ibkrPortfolio()
  const second = await ibkrPortfolio(first.accounts[1].key)
  assert.equal(second.net, 600)
  assert.equal(second.daily, null)
  assert.equal(second.holdings.length, 0)
  assert.equal(calls.length, 8)
})

for (const [minutes, bar] of [[1, '1min'], [5, '5min'], [15, '15min'], [60, '1h'], [240, '4h'], [1440, '1d']]) {
  test('verified loopback GETs for ' + bar + ', resolving only the US contract', async t => {
    const { ibkrHistory, calls } = await provider(t, listings, { ...history, barLength: minutes * 60 })
    const result = await ibkrHistory('AAPL', minutes)
    assert.equal(result.delayed, false)
    assert.equal(calls.length, 2)
    for (const options of calls) {
      assert.equal(options.hostname, '127.0.0.1')
      assert.equal(options.port, 5000)
      assert.equal(options.servername, 'localhost')
      assert.equal(options.rejectUnauthorized, true)
      assert.equal(options.agent, false)
      assert.deepEqual(Object.keys(options.headers), ['Host', 'Accept'])
      assert.ok(options.signal instanceof AbortSignal)
    }
    assert.equal(calls[0].signal, calls[1].signal)
    assert.equal(calls[0].path, '/v1/api/trsrv/stocks?symbols=AAPL')
    const url = new URL(calls[1].path, 'https://localhost:5000')
    assert.equal(url.pathname, '/v1/api/iserver/marketdata/history')
    assert.equal(url.searchParams.get('conid'), '265598')
    assert.equal(url.searchParams.get('bar'), bar)
    assert.equal(url.searchParams.get('outsideRth'), 'false')
    assert.equal(url.searchParams.get('source'), 'Last')
  })
}

test('sorts, deduplicates, converts milliseconds, and keeps the last 48 closed-session bars', async t => {
  const data = Array.from({ length: 55 }, (_, n) => row(n)).reverse()
  data.push({ ...row(54), c: 103 })
  const { ibkrHistory } = await provider(t, listings, { ...history, data, mdAvailability: 'DPB' })
  const { bars, delayed } = await ibkrHistory('AAPL', 1)
  assert.equal(delayed, true)
  assert.equal(bars.length, 48)
  assert.deepEqual(bars.map(bar => bar.time), Array.from({ length: 48 }, (_, n) => start / 1000 + (n + 7) * 60))
  assert.deepEqual(bars.at(-1), { time: row(54).t / 1000, open: 101, high: 104, low: 100, close: 103 })
})

test('reports frozen, frozen delayed, and unknown timelines and reuses a contract', async t => {
  const replies = ['Z', 'YpB', 'S', undefined].map(mdAvailability => ({ ...history, mdAvailability, mktDataDelay: 22 }))
  const { ibkrHistory, calls } = await provider(t, listings, ...replies)
  for (const expected of [[false, true], [true, true], [null, false], [null, false]]) {
    const { delayed, frozen } = await ibkrHistory('AAPL', 15)
    assert.deepEqual([delayed, frozen], expected)
  }
  assert.equal(calls.length, 5)
})

test('one fallback for an empty weekend window and one request chain for duplicate reads', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2024, 6, 7, 18) })
  const { ibkrHistory, calls } = await provider(t, listings, { data: [] }, history)
  const results = await Promise.all([ibkrHistory('AAPL', 1), ibkrHistory('AAPL', 1)])
  assert.deepEqual(results[0], results[1])
  assert.equal(results[0].bars.length, 2)
  assert.equal(calls.length, 3)
  assert.equal(new URL(calls[2].path, 'https://localhost').searchParams.get('startTime'), '20240705-21:00:00')
})

test('rejects missing or ambiguous US contracts', async t => {
  const listingsFor = contracts => ({ AAPL: [{ assetClass: 'STK', contracts }] })
  const { ibkrHistory, calls } = await provider(t, listingsFor([]), listingsFor([contract, { ...contract, conid: 1 }]))
  await assert.rejects(ibkrHistory('AAPL', 15), /unique US/)
  await assert.rejects(ibkrHistory('AAPL', 15), /unique US/)
  assert.equal(calls.length, 2)
})

test('a holiday closure reported as a history error falls back to the previous Friday', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2024, 8, 3, 12) })
  const { ibkrHistory, calls } = await provider(t, listings, { http: 500, error: 'HMDS query returned no data' }, history)
  assert.equal((await ibkrHistory('AAPL', 1)).bars.length, 2)
  assert.equal(new URL(calls[2].path, 'https://localhost').searchParams.get('startTime'), '20240830-21:00:00')
})

test('rejects mismatched, invalid or empty histories', async t => {
  const { ibkrHistory } = await provider(t, listings,
    { ...history, symbol: 'NVDA' }, { ...history, barLength: 60 },
    { data: [row(0), { ...row(1), h: 99 }] }, { data: [] })
  for (const expected of [/Invalid/, /Invalid/, /Invalid/, /No IBKR bars/]) {
    await assert.rejects(ibkrHistory('AAPL', 15), expected)
  }
})

test('sanitizes connection, certificate, login and permission failures', async t => {
  const { ibkrHistory } = await provider(t, Error('private detail'),
    Object.assign(Error('private detail'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
    { http: 401, error: 'private detail' }, { http: 302 }, { http: 403, error: 'no subscriptions: private detail' })
  for (const expected of [/running/, /TLS/, /Sign in/, /Sign in/, /permissions/]) {
    await assert.rejects(ibkrHistory('AAPL', 15), error => {
      assert.doesNotMatch(error.message, /private detail/)
      return expected.test(error.message)
    })
  }
})

test('handles unavailable data, HTML login, throttling and malformed replies', async t => {
  const { ibkrHistory } = await provider(t, listings, { mdAvailability: 'N' }, '<html>', { http: 429 }, '{')
  for (const expected of [/permissions/, /Sign in/, /limit/, /Invalid/]) {
    await assert.rejects(ibkrHistory('AAPL', 15), expected)
  }
})

test('bounds request bursts', async t => {
  const { ibkrHistory, calls } = await provider(t, listings, history, history, history, history)
  for (let i = 0; i < 4; i++) await ibkrHistory('AAPL', 15)
  await assert.rejects(ibkrHistory('AAPL', 15), /limit/)
  assert.equal(calls.length, 5)
})
