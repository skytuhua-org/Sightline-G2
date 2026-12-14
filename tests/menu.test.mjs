import test from 'node:test'
import assert from 'node:assert/strict'
import { glassMenu, portfolioPanel } from '../src/menu.ts'
import { listLayout } from '../src/menuLayout.ts'

const panel = { label: 'Zoom', title: '24 bars', rows: [['Market', 'AAPL']] }

test('double tap returns one level, system swipe and tap execute the visible first row', t => {
  const pages = []
  const menu = glassMenu(page => pages.push(page))
  const changed = t.mock.fn()
  const closed = t.mock.fn()
  const zoom = () => menu.open(panel, [['12 bars', changed], ['24 bars', changed]], root)
  const root = () => menu.open({ ...panel, label: 'Chart' }, [['Zoom', zoom]], closed)
  root()
  menu.navigate('tap')
  menu.back()
  assert.equal(menu.active, true)
  assert.equal(changed.mock.callCount(), 0)
  assert.equal(closed.mock.callCount(), 0)
  menu.navigate(-1)
  assert.equal(pages.at(-1).items[0], 'Back')
  menu.navigate('tap')
  assert.equal(menu.active, false)
  assert.equal(closed.mock.callCount(), 1)
})

test('native selection uses the original index even with an active marker', () => {
  const pages = []
  const picked = []
  const menu = glassMenu(page => pages.push(page))
  menu.open(panel, [
    ['6 bars · Ultra close', () => picked.push(6)],
    ['12 bars · Close', () => picked.push(12)],
    ['24 bars · Active', () => picked.push(24)]
  ], () => picked.push('back'))
  assert.deepEqual(pages, [{
    panel, items: ['6 bars · Ultra close', '12 bars · Close', '24 bars · Active', 'Back']
  }])
  menu.select(20)
  menu.select(1)
  assert.deepEqual(picked, [12])
  assert.equal(menu.active, false)
})

test('large menus preserve navigation and callback indices beyond the SDK limit', () => {
  let page
  let picked
  const menu = glassMenu(value => page = value)
  menu.open(panel, Array.from({ length: 40 }, (_, i) => ['Stock ' + i, () => picked = i]), () => {})
  assert.equal(page.items.length, 20)
  assert.deepEqual(page.items.slice(-2), ['More…', 'Back'])
  menu.select(18)
  assert.deepEqual(page.items.slice(-2), ['More…', 'Previous'])
  menu.select(18)
  assert.equal(page.items[0], 'Stock 36')
  menu.back()
  assert.equal(page.items[0], 'Stock 18')
  menu.select(17)
  assert.equal(picked, 35)
})

test('portfolio separates a signed change from cash and supports missing data', () => {
  const data = { net: 124500, currency: 'USD', daily: 1240, unrealized: -8420, cash: 14200, holdings: [] }
  assert.deepEqual(portfolioPanel(data), {
    label: 'Portfolio', title: '$124,500',
    rows: [['Day P&L', '+1,240'], ['Unrealized', '-8,420'], ['Cash', '$14,200']]
  })
  const statement = portfolioPanel({ ...data, currency: 'EUR', daily: null, realized: 0, cash: 12345678 })
  assert.deepEqual(statement.rows[1], ['Realized', '0'])
  assert.deepEqual(statement.rows[2], ['Cash', 'EUR 12.35M'])
  assert.match(portfolioPanel().rows[1][0], /Sync/)
})

test('native menus, wide lists and grids fit G2 geometry, stacking and event limits', () => {
  const rows = [['Day P&L', '0'], ['Unrealized', '0'], ['Cash', '$0']]
  for (const wide of [true, false, undefined]) {
    const grid = wide === undefined
    const page = listLayout({ panel: { ...panel, wide, rows: grid ? rows.concat(rows) : rows }, items: grid ? [] : ['Stock', 'Back'] })
    const parts = [...page.textObject, ...page.listObject]
    assert.equal(parts.length, page.containerTotalNum)
    assert.ok(parts.length <= 12 && page.textObject.length <= 8)
    assert.equal(page.imageObject, undefined)
    assert.equal(new Set(parts.map(p => p.zOrderIndex)).size, parts.length)
    assert.equal(new Set(parts.map(p => p.containerID)).size, parts.length)
    assert.deepEqual(parts.filter(p => p.isEventCapture), grid ? [parts[0]] : page.listObject)
    for (const part of parts) {
      assert.ok(part.xPosition + part.width <= 576 && part.yPosition + part.height <= 288)
    }
  }
})

test('a holding without a chart stays on the same page without rebuilding', () => {
  const pages = []
  const menu = glassMenu(page => pages.push(page))
  menu.open(panel, [['Unavailable (no chart)', null]], () => {})
  menu.select(0)
  assert.equal(menu.active, true)
  assert.equal(pages.length, 1)
})
