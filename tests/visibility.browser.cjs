// Hidden/visible lifecycle integration against the standalone build.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      window.__hidden = false
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden })
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__hidden ? 'hidden' : 'visible' })
      window.fetchRecords = []
      const originalFetch = window.fetch.bind(window)
      window.fetch = (input, init = {}) => {
        const record = { url: String(input), aborted: false }
        init.signal?.addEventListener('abort', () => { record.aborted = true })
        window.fetchRecords.push(record)
        return originalFetch(input, init)
      }
      window.bridgeCalls = []
      window.flutter_inappwebview = {
        async callHandler(_, request) {
          const { method, data } = JSON.parse(request)
          window.bridgeCalls.push(method)
          if (method === 'createStartUpPageContainer' || method === 'rebuildPageContainer') {
            window.g2Title = data.textObject?.[0]?.content ?? ''
            window.g2Items = data.listObject?.[0]?.itemContainer?.itemName ?? []
          }
          return method === 'createStartUpPageContainer' || method === 'updateImageRawData' ? 0 : true
        }
      }
      localStorage.setItem('sightline.portfolio.v1', JSON.stringify({
        period: '2026-12-11', accounts: [], selected: '', currency: 'USD',
        holdings: [{ symbol: 'AAPL', name: 'Apple', assetClass: 'STK', exchange: 'NASDAQ', currency: 'USD',
          quantity: 2, price: 200, average: 180, value: 400, unrealized: 40, realized: null, contractId: null }],
        cash: 100, net: 1000, realized: null, daily: null, unrealized: null,
        available: null, margin: null, buyingPower: null, excess: null
      }))
    })
    await page.route(/^https:/, route => {
      if (route.request().url().includes('ndcdyn.interactivebrokers.com')) return new Promise(() => {})
      return route.abort()
    })
    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForSelector('main:not([inert])')
    await page.waitForFunction(() => window.EvenAppBridge && document.querySelector('#positions').children.length === 1)
    const positionsBefore = await page.locator('#positions').evaluate(node => node.innerHTML)
    const titleBefore = await page.evaluate(() => window.g2Title)

    await page.click('#flex summary')
    await page.fill('#flexToken', 'abcDEF123456')
    await page.fill('#flexQuery', '123456')
    await page.click('#syncFlex')
    await page.waitForFunction(() => window.fetchRecords.some(record => record.url.includes('SendRequest')))
    assert.equal(await page.evaluate(() => window.fetchRecords[0].aborted), false)

    await page.evaluate(() => {
      window.__hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.waitForFunction(() => window.fetchRecords.some(record => record.url.includes('SendRequest') && record.aborted))
    assert.equal(await page.locator('#positions').evaluate(node => node.innerHTML), positionsBefore)
    assert.equal(await page.evaluate(() => window.g2Title), titleBefore)

    const rebuildsBefore = await page.evaluate(() => window.bridgeCalls.filter(method => method === 'rebuildPageContainer').length)
    await page.evaluate(() => {
      window.__hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.waitForFunction(() => new Promise(resolve => setTimeout(() => resolve(true), 0)))
    assert.equal(await page.evaluate(before => window.bridgeCalls.filter(method => method === 'rebuildPageContainer').length, rebuildsBefore), rebuildsBefore)
    assert.equal(await page.locator('#positions').evaluate(node => node.innerHTML), positionsBefore)

    // Phone visibility is not glasses foreground state. A user already looking at
    // the glasses must still be able to navigate while the phone page is hidden.
    await page.evaluate(() => {
      window.__hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const hiddenRebuildsBefore = await page.evaluate(() => window.bridgeCalls.filter(method => method === 'rebuildPageContainer').length)
    await page.evaluate(() => {
      window.EvenAppBridge.handleEvenHubEventChanged({
        type: 'listEvent', jsonData: { eventType: 0, currentSelectItemIndex: 0 }
      })
    })
    await page.waitForFunction(before => window.bridgeCalls.filter(method => method === 'rebuildPageContainer').length > before, hiddenRebuildsBefore)
    assert.match(await page.evaluate(() => window.g2Title), /HOLDINGS/i)
    assert.deepEqual(errors, [])
    console.log('Hidden/visible lifecycle integration checks passed.')
  } finally {
    await browser.close()
  }
}

check().catch(error => { console.error(error); process.exitCode = 1 })
