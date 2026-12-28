import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFavorites } from '../src/favorites.ts'

function open(storage) {
  globalThis.localStorage = storage
  return createFavorites()
}

const stock = { provider: 'stock', symbol: 'MSFT' }
const nvidia = { provider: 'stock', symbol: 'NVDA' }
const apple = { provider: 'stock', symbol: 'AAPL' }

function storage(initial) {
  const data = new Map([['sightline.favorites', initial]])
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value)
  }
}

test('favorites persist additions, order and removal', () => {
  const store = storage()
  const favorites = open(store)
  assert.equal(favorites.toggle(stock), true)
  favorites.toggle(nvidia)
  favorites.toggle(apple)
  favorites.move(stock, -1)
  favorites.move(apple, 1)
  favorites.move(nvidia, -1)
  assert.deepEqual(open(store).items, [nvidia, stock, apple])
  favorites.move(stock, 1)
  assert.equal(favorites.toggle({ provider: 'stock', symbol: ' nvda ' }), false)
  const restored = open(store)
  assert.deepEqual(restored.items, [apple, stock])
  assert.equal(restored.has(stock), true)
  assert.equal(restored.has(nvidia), false)
})

test('G2 swipes enter from either end and wrap in phone order', () => {
  const favorites = open(storage())
  assert.equal(favorites.next(stock, 1), undefined)
  favorites.toggle(stock)
  assert.deepEqual(favorites.next(stock, -1), stock)
  favorites.toggle(nvidia)
  assert.deepEqual(favorites.next(apple, 1), stock)
  assert.deepEqual(favorites.next(apple, -1), nvidia)
  assert.deepEqual(favorites.next(nvidia, 1), stock)
  assert.deepEqual(favorites.next(stock, -1), nvidia)
  favorites.move(nvidia, -1)
  assert.deepEqual(favorites.next(apple, 1), nvidia)
})

test('favorites discard malformed, unsupported and duplicate saved entries', () => {
  assert.deepEqual(open(storage('{')).items, [])
  const entries = [null, stock, { ...stock, symbol: 'msft' }, { provider: 'kraken', symbol: 'BTC' },
    { provider: 'other', symbol: 'MSFT' }, { ...stock, symbol: '../' }, nvidia]
  assert.deepEqual(open(storage(JSON.stringify(entries))).items, [stock, nvidia])
})

test('blocked storage leaves favorites usable for this session', () => {
  function blocked() { throw Error('Storage blocked') }
  const favorites = open({ getItem: blocked, setItem: blocked, removeItem: blocked })
  favorites.toggle(nvidia)
  assert.deepEqual(favorites.next(stock, 1), nvidia)
})

test('old IBKR favorites migrate to the US stock feed without duplicates', () => {
  const saved = storage(JSON.stringify([{ provider: 'ibkr', symbol: 'AAPL' }, apple, nvidia]))
  assert.deepEqual(open(saved).items, [apple, nvidia])
})

test('favorites.add normalizes tickers, skips duplicates, and rejects invalid inputs', () => {
  const store = storage()
  const favorites = open(store)
  assert.equal(favorites.add(' pltr '), true)
  assert.equal(favorites.add('PLTR'), false, 'already present returns false without removing')
  assert.equal(favorites.has({ provider: 'stock', symbol: 'PLTR' }), true)
  assert.equal(favorites.add('brk b'), true)
  assert.equal(favorites.has({ provider: 'stock', symbol: 'BRK.B' }), true)
  assert.equal(favorites.add('../bad'), false)
  assert.deepEqual(favorites.items.map(item => item.symbol), ['PLTR', 'BRK.B'])
})
