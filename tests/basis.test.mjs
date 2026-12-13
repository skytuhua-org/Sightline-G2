import test from 'node:test'
import assert from 'node:assert/strict'
import { LineStyle } from 'lightweight-charts'
import { addBasis, holdingBasis } from '../src/basis.ts'

const holding = { symbol: 'AMD', exchange: 'NASDAQ', currency: 'USD', average: 102, quantity: 3 }

test('basis follows the selected stock listing or IBKR contract and its quote currency', () => {
  assert.equal(holdingBasis(holding, 'stock'), 102)
  assert.equal(holdingBasis(holding, 'stock', 'EUR'), undefined)
  assert.equal(holdingBasis(holding, 'kraken'), undefined)
  assert.equal(holdingBasis(holding, 'ibkr'), undefined)
  assert.equal(holdingBasis({ ...holding, symbol: 'AAPL' }, 'ibkr'), 102)
  const foreign = { ...holding, exchange: 'TSE', currency: 'CAD', contractId: 42, quantity: -2 }
  assert.equal(holdingBasis(foreign, 'ibkr'), 102)
  assert.equal(holdingBasis(foreign, 'ibkr', 'USD'), undefined)
  assert.equal(holdingBasis(foreign, 'stock'), undefined)
})

test('missing or closed holdings and invalid prices produce no line', () => {
  assert.equal(holdingBasis(undefined, 'stock'), undefined)
  assert.equal(holdingBasis({ ...holding, quantity: 0 }, 'stock'), undefined)
  for (const average of [null, undefined, 0, -1, NaN, Infinity, '102']) {
    assert.equal(holdingBasis({ ...holding, average }, 'stock'), undefined)
    addBasis({}, average, false)
  }
})

function render(basis, glasses = false) {
  const series = {
    applyOptions(options) { this.scale = options.autoscaleInfoProvider },
    createPriceLine(line) { this.line = line }
  }
  addBasis(series, basis, glasses)
  return series
}

test('phone and G2 label the exact basis with long dashes', () => {
  for (const glasses of [false, true]) {
    const { line } = render(102.125, glasses)
    assert.equal(line.price, 102.125)
    assert.equal(line.title, 'Avg')
    assert.equal(line.axisLabelVisible, true)
    assert.equal(line.lineStyle, LineStyle.LargeDashed)
    assert.equal(line.color, glasses ? '#fff' : '#7338ad')
  }
})

test('include nearby averages while preserving margins and the scale for distant or flat prices', () => {
  const info = { priceRange: { minValue: 100, maxValue: 120 }, margins: { above: 2, below: 4 } }
  const scale = basis => render(basis).scale(() => info)
  assert.deepEqual(scale(95), { ...info, priceRange: { minValue: 95, maxValue: 120 } })
  assert.deepEqual(scale(125), { ...info, priceRange: { minValue: 100, maxValue: 125 } })
  for (const basis of [94, 105, 126, 10000]) assert.deepEqual(scale(basis), info)
  const flat = { priceRange: { minValue: 100, maxValue: 100 } }
  assert.deepEqual(render(101).scale(() => flat), flat)
  assert.equal(render(101).scale(() => null), null)
})
