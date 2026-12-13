import test from 'node:test'
import assert from 'node:assert/strict'
import { glassMenu } from '../src/menu.ts'

test('double tap on a submenu returns one level without executing the highlighted action', t => {
  const ctx = { fillRect() {}, fillText() {} }
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) }
  t.after(() => { delete globalThis.document })
  const menu = glassMenu(() => {})
  const changed = t.mock.fn()
  const closed = t.mock.fn()
  const interval = () => menu.open('Interval', [['15m', changed], ['1h', changed]], root, 1)
  const root = () => menu.open('Chart', [['Interval', interval]], closed)
  root()
  menu.navigate('tap')
  menu.back()
  assert.equal(menu.active, true)
  assert.equal(changed.mock.callCount(), 0)
  assert.equal(closed.mock.callCount(), 0)
  menu.navigate(-1)
  menu.navigate('tap')
  assert.equal(menu.active, false)
  assert.equal(closed.mock.callCount(), 1)
})

test('native list menu publishes labels without drawing canvas and executes by selected index', t => {
  const frames = []
  const lists = []
  const picked = []
  const menu = glassMenu(frame => frames.push(frame), (title, items) => lists.push({ title, items }))
  menu.open('Zoom', [
    ['6 bars · Ultra close', () => picked.push(6)],
    ['12 bars · Close', () => picked.push(12)],
    ['24 bars · Default', () => picked.push(24)]
  ], () => picked.push('back'))
  assert.equal(frames.length, 0)
  assert.deepEqual(lists, [{
    title: 'Zoom',
    items: ['6 bars · Ultra close', '12 bars · Close', '24 bars · Default', 'Back']
  }])
  menu.select(1)
  assert.deepEqual(picked, [12])
  assert.equal(menu.active, false)
})
