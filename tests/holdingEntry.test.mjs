import test from 'node:test'
import assert from 'node:assert/strict'
import { removeHolding, upsertHolding } from '../src/holdingEntry.ts'
import { chartSymbol, hasUSChart } from '../src/statement.ts'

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

test('adding to an imported position keeps its market price and an unknown average', () => {
  const nvda = {
    symbol: 'NVDA', name: 'NVIDIA', currency: 'USD', assetClass: 'STK', exchange: 'NASDAQ',
    quantity: 100, price: 200, value: 20000, average: 50, unrealized: 15000, realized: null
  }
  const imported = {
    source: { broker: 'ibkr', label: 'IBKR', kind: 'positions' }, currency: 'USD', period: '2026-12-24',
    holdings: [nvda], net: 30000, daily: null, unrealized: 15000, realized: null, cash: 10000,
    buyingPower: null, available: null, excess: null, margin: null
  }
  const updated = upsertHolding(imported, { symbol: 'NVDA', quantity: 1, price: 100 })
  assert.equal(updated.holdings[0].price, 200)
  assert.equal(updated.holdings[0].value, 20200)
  assert.equal(updated.net, 30200)
  assert.ok(Math.abs(updated.holdings[0].unrealized - 15100) < 0.01)

  const unknownCost = { ...imported, holdings: [{ ...nvda, average: null, unrealized: null }], unrealized: null }
  const merged = upsertHolding(unknownCost, { symbol: 'NVDA', quantity: 1, price: 100 })
  assert.equal(merged.holdings[0].average, null)
  assert.equal(merged.holdings[0].unrealized, null)
})

test('IBKR share classes chart and can be removed', () => {
  const row = { symbol: 'BF B', name: 'Brown-Forman', currency: 'USD', assetClass: 'STK', exchange: 'NYSE',
    quantity: 1, price: 28, value: 28, average: 28, unrealized: 0, realized: null }
  assert.equal(chartSymbol('BF B'), 'BF.B')
  assert.equal(hasUSChart(row), true)
  const current = { currency: 'USD', period: '2026-12-24', holdings: [row], net: 100 }
  assert.deepEqual(removeHolding(current, 'BF B').holdings, [])
})

test('adding shares never invents a market price or a zero P&L for unknown figures', () => {
  const row = {
    symbol: 'NVDA', name: 'NVIDIA', currency: 'USD', assetClass: 'STK', exchange: 'NASDAQ',
    quantity: 100, price: null, value: 20000, average: 50, unrealized: 15000, realized: null
  }
  const other = { ...row, symbol: 'AMD', price: 10, value: 1000, average: null, unrealized: null }
  const base = {
    source: { broker: 'fidelity', label: 'Fidelity', kind: 'positions' }, currency: 'USD', period: '2026-12-24',
    holdings: [row], net: 30000, daily: null, unrealized: 15000, realized: null, cash: 10000,
    buyingPower: null, available: null, excess: null, margin: null
  }
  const buy = { symbol: 'NVDA', quantity: 1, price: 100 }

  const fromValue = upsertHolding(base, buy)
  assert.equal(fromValue.holdings[0].value, 20200)
  assert.equal(fromValue.net, 30200)

  const unknown = upsertHolding({ ...base, holdings: [{ ...row, value: null, unrealized: null }], unrealized: null }, buy)
  assert.deepEqual([unknown.holdings[0].price, unknown.holdings[0].value, unknown.holdings[0].unrealized], [null, null, null])
  assert.equal(unknown.net, 30100)

  const partial = upsertHolding({ ...base, holdings: [row, other] }, buy)
  assert.ok(Math.abs(partial.unrealized - 15100) < 0.01, 'the broker total moves by the change in this position')

  const mapped = {
    ...base, source: { broker: 'manual', label: 'Manually mapped positions', kind: 'positions' },
    holdings: [{ ...row, price: 200 }, other]
  }
  const once = upsertHolding(mapped, buy)
  const twice = upsertHolding(once, buy)
  assert.equal(twice.holdings[0].price, 200)
  assert.equal(twice.unrealized, null)
  assert.equal(twice.source.label, 'Manually mapped positions')
  assert.equal(removeHolding(twice, 'NVDA').unrealized, null)
})

test('share classes can be added and removed in any typed form', () => {
  const portfolio = upsertHolding(undefined, { symbol: 'bf b', quantity: 1, price: 28 })
  assert.equal(portfolio.holdings[0].symbol, 'BF.B')
  assert.equal(removeHolding(portfolio, ' bf b '), undefined)
})

test('portfolio totals move only by what an added or removed position is known to be worth', () => {
  const row = {
    symbol: 'NVDA', name: 'NVIDIA', currency: 'USD', assetClass: 'STK', exchange: 'NASDAQ',
    quantity: 100, price: 200, value: 20000, average: 50, unrealized: null, realized: null
  }
  const other = { ...row, symbol: 'AMD', average: null }
  const base = {
    source: { broker: 'fidelity', label: 'Fidelity', kind: 'positions' }, currency: 'USD', period: '2026-12-24',
    holdings: [row, other], net: 40000, daily: null, unrealized: 15000, realized: null, cash: null,
    buyingPower: null, available: null, excess: null, margin: null
  }
  assert.equal(upsertHolding(base, { symbol: 'NVDA', quantity: 1, price: 100 }).unrealized, 15100)

  const known = { ...base, unrealized: 15200, holdings: [{ ...row, unrealized: 15000 }, { ...other, unrealized: 200 }] }
  assert.equal(removeHolding(known, 'NVDA').unrealized, 200)
  assert.equal(removeHolding(base, 'NVDA').unrealized, null)

  const mapped = {
    ...base, source: { broker: 'manual', label: 'Manually mapped positions', kind: 'positions' },
    holdings: [{ ...row, value: null }], net: 20000
  }
  const added = upsertHolding(mapped, { symbol: 'AAPL', quantity: 1, price: 100 })
  assert.equal(added.net, 20100)
  assert.equal(removeHolding(added, 'AAPL').net, 20000)
})

const position = (symbol, currency, quantity, price, average) => ({ symbol, name: symbol, currency, assetClass: 'STK',
  quantity, price, value: quantity * price, average, unrealized: quantity * (price - average), realized: null })
const account = (holdings, over) => ({ source: { broker: 'ibkr', label: 'IBKR Activity Statement', kind: 'positions' },
  currency: 'USD', period: '2026-12-11', holdings, net: null, daily: null, unrealized: null, realized: null, cash: null,
  buyingPower: null, available: null, excess: null, margin: null, ...over })

test('totals never add different currencies together', () => {
  const mixed = account([position('AAPL', 'USD', 10, 200, 150), position('RY', 'CAD', 100, 140, 100)], { net: 12320, unrealized: 3420 })
  const added = upsertHolding(mixed, { symbol: 'NVDA', quantity: 1, price: 100 })
  assert.equal(added.unrealized, 3420, 'the broker total stays when rows cannot be added up')
  assert.equal(added.net, 12420)
  const removed = removeHolding(mixed, 'RY')
  assert.equal(removed.net, null, 'no exchange rate, so the total is unknown')
  assert.equal(removed.unrealized, null)

  const euro = account([position('SAP', 'EUR', 10, 200, 150)], { currency: 'EUR', source: { broker: 'manual', label: 'Manually mapped positions', kind: 'positions' } })
  assert.equal(upsertHolding(euro, { symbol: 'AAPL', quantity: 1, price: 200 }).net, null)
})

test('adding and removing a US stock leaves a foreign account total alone', () => {
  const euro = account([position('SAP', 'EUR', 10, 200, 150)], { currency: 'EUR', net: 10000, unrealized: 500 })
  const back = removeHolding(upsertHolding(euro, { symbol: 'AAPL', quantity: 1, price: 200 }), 'AAPL')
  assert.equal(back.net, 10000)
  assert.equal(back.unrealized, 500)
})

test('removing a position removes only that row', () => {
  const dual = account([position('SHOP', 'CAD', 10, 150, 100), position('SHOP', 'USD', 20, 110, 100)])
  assert.deepEqual(removeHolding(dual, 'SHOP', 1).holdings.map(row => row.currency), ['CAD'])
  assert.deepEqual(removeHolding(dual, 'SHOP', 0).holdings.map(row => row.currency), ['USD'])
  for (const symbol of ['AAPL 21JAN28 150 C', '7203', 'BTC']) {
    const rows = account([position(symbol, 'USD', 1, 1, 1), position('AAPL', 'USD', 1, 1, 1)])
    assert.deepEqual(removeHolding(rows, symbol, 0).holdings.map(row => row.symbol), ['AAPL'])
  }
})

test('adding to a row with no currency joins that row', () => {
  const next = upsertHolding(account([position('AAPL', '', 10, 200, 200)], { currency: '' }), { symbol: 'AAPL', quantity: 5, price: 200 })
  assert.equal(next.holdings.length, 1)
  assert.equal(next.holdings[0].quantity, 15)
  assert.equal(next.holdings[0].currency, 'USD')
})
