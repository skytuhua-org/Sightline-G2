// Run with the standalone build served at 127.0.0.1:5201. No real credentials or network.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const row = { symbol: 'AAPL', name: 'Apple', assetClass: 'STK', exchange: 'NASDAQ', currency: 'USD',
  quantity: 4.5, price: 230, average: 210, value: 1035, unrealized: 90, realized: null, contractId: null }
const report = { period: '2026-12-11', accounts: [], selected: '', currency: 'USD', holdings: [row],
  cash: 1500, net: 12345, realized: null, daily: null, unrealized: null, available: null, margin: null, buyingPower: null, excess: null }

async function test() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(data => localStorage.setItem('sightline.portfolio.v1', JSON.stringify(data)), report)
    let count = 0
    let limited = false
    let last = 240
    let stream
    await page.routeWebSocket('wss://ws.finnhub.io/**', ws => {
      stream = ws
      ws.onMessage(message => assert.deepEqual(JSON.parse(message), { type: 'subscribe', symbol: 'AAPL' }))
    })
    await page.route(/^https:/, route => {
      const url = new URL(route.request().url())
      if (url.hostname !== 'finnhub.io') return route.abort()
      assert.equal(url.searchParams.get('symbol'), 'AAPL')
      assert.equal(url.searchParams.get('token'), 'test-only')
      count++
      return route.fulfill({ status: limited ? 429 : 200, json: { c: last, pc: 236, t: Math.floor(Date.now()/1000) } })
    })
    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForSelector('main:not([inert])')
    await page.click('#prices summary')
    async function start() {
      await page.fill('#priceKey', 'test-only')
      await page.click('#connectPrices')
      assert.equal(await page.inputValue('#priceKey'), '')
    }
    await start()
    const balance = value => page.waitForFunction(v => document.querySelector('#balances').textContent.includes(v), value, { timeout: 8000 })
    await balance('12,390')
    stream.send(JSON.stringify({ type: 'trade', data: [{ s: 'AAPL', p: 242, t: Date.now() }] }))
    await balance('12,399')
    await page.focus('#positions summary')
    stream.send(JSON.stringify({ type: 'trade', data: [{ s: 'AAPL', p: 243, t: Date.now() + 1 }] }))
    await balance('12,403.50')
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'SUMMARY', 'live repaints must preserve positions keyboard focus')
    assert.match(await page.evaluate(() => document.activeElement?.textContent || ''), /AAPL/)
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
    assert.equal(await page.evaluate(() => localStorage.getItem('sightline.portfolio.v1')), JSON.stringify(report))
    assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes('test-only'))
    // Simulate a dropped stream. HTTP should recover before the 60s seed refresh.
    last = 244
    stream.close()
    await balance('12,408')
    assert.equal(count, 2)
    await page.click('#stopPrices')
    await balance('12,345')
    limited = true
    await start()
    await page.waitForFunction(() => document.querySelector('#priceStatus').textContent.includes('limit reached'), null, { timeout: 8000 })
    await page.waitForTimeout(5500)
    assert.equal(count, 3)
    assert.deepEqual(errors, [])
    console.log('Snapshot, stream, disconnect fallback, statement preservation, key removal and rate limit passed.')
  } finally { await browser.close() }
}
test().catch(error => { console.error(error); process.exitCode = 1 })
