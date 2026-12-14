import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFavorites } from '../src/favorites.ts'

const stock = { provider: 'stock', symbol: 'BTC' }
const crypto = { provider: 'kraken', symbol: 'BTC' }
const apple = { provider: 'stock', symbol: 'AAPL' }

function storage(initial) {
  const data = new Map([['sightline.favorites', initial]])
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value)
  }
}

test('favorites distinguish providers and persist additions, order and removal', () => {
  const store = storage()
  const favorites = createFavorites(store)
  assert.equal(favorites.toggle(stock), true)
  favorites.toggle(crypto)
  favorites.toggle(apple)
  favorites.move(stock, -1)
  favorites.move(apple, 1)
  favorites.move(crypto, -1)
  assert.deepEqual(createFavorites(store).items, [crypto, stock, apple])
  favorites.move(stock, 1)
  assert.equal(favorites.toggle({ provider: 'kraken', symbol: ' btc ' }), false)
  const restored = createFavorites(store)
  assert.deepEqual(restored.items, [apple, stock])
  assert.equal(restored.has(stock), true)
  assert.equal(restored.has(crypto), false)
})

test('G2 swipes enter from either end and wrap in phone order', () => {
  const favorites = createFavorites(storage())
  assert.equal(favorites.next(stock, 1), undefined)
  favorites.toggle(stock)
  assert.deepEqual(favorites.next(stock, -1), stock)
  favorites.toggle(crypto)
  assert.deepEqual(favorites.next(apple, 1), stock)
  assert.deepEqual(favorites.next(apple, -1), crypto)
  assert.deepEqual(favorites.next(crypto, 1), stock)
  assert.deepEqual(favorites.next(stock, -1), crypto)
  favorites.move(crypto, -1)
  assert.deepEqual(favorites.next(apple, 1), crypto)
})

test('favorites discard malformed, unsupported and duplicate saved entries', () => {
  assert.deepEqual(createFavorites(storage('{')).items, [])
  const entries = [null, stock, { ...stock, symbol: 'btc' }, { ...crypto, symbol: 'BAD' },
    { provider: 'other', symbol: 'BTC' }, { ...stock, symbol: '../' }, crypto]
  assert.deepEqual(createFavorites(storage(JSON.stringify(entries))).items, [stock, crypto])
})

test('blocked storage leaves favorites usable for this session', () => {
  function blocked() { throw Error('Storage blocked') }
  const favorites = createFavorites({ getItem: blocked, setItem: blocked })
  favorites.toggle(crypto)
  assert.deepEqual(favorites.next(stock, 1), crypto)
})

test('old IBKR favorites migrate to the US stock feed without duplicates', () => {
  const saved = storage(JSON.stringify([{ provider: 'ibkr', symbol: 'AAPL' }, apple, crypto]))
  assert.deepEqual(createFavorites(saved).items, [apple, crypto])
})
