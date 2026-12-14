import test from 'node:test'
import assert from 'node:assert/strict'
import { estimate, readPrice, fresh } from '../src/live.ts'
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
