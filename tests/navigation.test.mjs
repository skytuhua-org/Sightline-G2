import test from 'node:test'
import assert from 'node:assert/strict'
import { navigation } from '../src/navigation.ts'

test('Home is the root screen and Holdings preserves page offset back to Home', () => {
  const nav = navigation()
  assert.equal(nav.screen, 'home')
  nav.push('holdings')
  nav.offset = 19
  nav.push('quote')
  nav.push('options')
  nav.push('setting')
  nav.dismissOptions()
  assert.equal(nav.screen, 'quote')
  assert.equal(nav.back(), 'holdings')
  assert.equal(nav.offset, 19)
  assert.equal(nav.back(), 'home')
  assert.equal(nav.back(), 'home')
})

test('Back cancels one unfinished choice and skips completed actions', () => {
  const nav = navigation()
  nav.reset('home', 'favorites', 'quote')
  nav.push('options')
  nav.push('setting')
  assert.equal(nav.back(), 'options')
  assert.equal(nav.back(), 'quote')
  nav.push('chart')
  for (let i = 0; i < 5; i++) {
    nav.push('options')
    nav.push('setting')
    nav.dismissOptions()
    assert.equal(nav.screen, 'chart')
  }
  assert.equal(nav.back(), 'quote')
  assert.equal(nav.back(), 'favorites')
  assert.equal(nav.back(), 'home')
})

test('hold discards the old branch and exit cancellation returns to Home', () => {
  const nav = navigation()
  nav.reset('home', 'movers', 'quote', 'chart', 'options', 'setting')
  nav.reset('home')
  assert.equal(nav.contains('movers'), false)
  nav.push('exit')
  assert.equal(nav.back(), 'home')
  assert.equal(nav.back(), 'home')
})

test('duplicate screen pushes do not create phantom back steps and dismissOptions clears nested option layers', () => {
  const nav = navigation()
  nav.reset('home', 'holdings', 'quote', 'chart')
  nav.push('chart')
  nav.push('options')
  nav.push('options')
  nav.push('setting')
  nav.push('setting')
  nav.dismissOptions()
  assert.equal(nav.screen, 'chart')
  assert.equal(nav.back(), 'quote')
  assert.equal(nav.back(), 'holdings')
  assert.equal(nav.back(), 'home')
})
