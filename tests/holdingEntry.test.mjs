import test from 'node:test'
import assert from 'node:assert/strict'
import { removeHolding, upsertHolding } from '../src/holdingEntry.ts'

test('upsertHolding creates a manual USD portfolio when starting empty and merges weighted average cost immutably', () => {
  const initial = upsertHolding(undefined, { symbol: 'pltr', quantity: 10, price: 80 }, '2026-12-15')
  assert.equal(initial.currency, 'USD')
  assert.equal(initial.period, '2026-12-15')
  assert.equal(initial.net, 800)
  assert.equal(initial.unrealized, 0)
  assert.equal(initial.source?.broker, 'manual')
  assert.equal(initial.holdings.length, 1)
  assert.deepEqual(initial.holdings[0], {
    symbol: 'PLTR',
    name: 'Palantir Technologies',
    currency: 'USD',
    assetClass: 'STK',
    usListing: true,
    quantity: 10,
    price: 80,
    average: 80,
    value: 800,
    unrealized: 0,
    realized: null
  })

  const merged = upsertHolding(initial, { symbol: 'PLTR', quantity: 10, price: 100 }, '2026-12-15')
  assert.equal(initial.holdings[0].quantity, 10, 'must not mutate previous portfolio')
  assert.equal(merged.holdings.length, 1)
  assert.equal(merged.holdings[0].quantity, 20)
  assert.equal(merged.holdings[0].average, 90)
  assert.equal(merged.holdings[0].price, 100)
  assert.equal(merged.holdings[0].value, 2000)
  assert.equal(merged.holdings[0].unrealized, 200)
  assert.equal(merged.net, 2000)
  assert.equal(merged.unrealized, 200)
})

test('upsertHolding appends to an imported broker portfolio without fabricating cash or mutating report rows', () => {
  const imported = {
    source: { broker: 'ibkr', label: 'IBKR Activity Statement', kind: 'positions', estimated: false },
    currency: 'USD',
    period: '2026-12-12',
    holdings: [{
      symbol: 'AAPL', name: 'Apple', currency: 'USD', assetClass: 'STK', exchange: 'NASDAQ',
      quantity: 5, price: 200, value: 1000, average: 150, unrealized: 250, realized: 20
    }],
    net: 1500, daily: 10, unrealized: 250, realized: 20, cash: 500,
    buyingPower: null, available: null, excess: null, margin: null
  }
  const updated = upsertHolding(imported, { symbol: 'NVDA', quantity: 2, price: 140 }, '2026-12-15')
  assert.equal(imported.holdings.length, 1)
  assert.equal(updated.holdings.length, 2)
  assert.equal(updated.cash, 500)
  assert.equal(updated.net, 1780)
  assert.match(updated.source?.label ?? '', /IBKR Activity Statement \+ manual/)

  const afterRemove = removeHolding(updated, 'NVDA')
  assert.equal(afterRemove?.holdings.length, 1)
  assert.equal(afterRemove?.holdings[0].symbol, 'AAPL')

  assert.throws(() => upsertHolding(undefined, { symbol: 'AAPL', quantity: -1, price: 100 }), /quantity/i)
  assert.throws(() => upsertHolding(undefined, { symbol: 'AAPL', quantity: 1, price: 0 }), /price/i)
  assert.throws(() => upsertHolding(undefined, { symbol: 'bitcoin', quantity: 1, price: 100 }), /ticker|stock/i)
})
