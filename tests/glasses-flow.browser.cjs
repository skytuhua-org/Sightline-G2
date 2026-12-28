// What the glasses show while the phone, the network and live prices change underneath them.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  const errors = []
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true })
    page.setDefaultTimeout(6000)
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      window.__hidden = false
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden })
      const holdings = ['MSFT', 'AMD', 'META', 'TSLA', 'NVDA'].map((symbol, i) => ({
        symbol, name: symbol, exchange: 'NASDAQ', assetClass: 'STK', currency: 'USD',
        quantity: 5, price: 100 + i, value: 500 + 5 * i, average: 90, unrealized: 50 + 5 * i, realized: null
      }))
      localStorage.setItem('sightline.portfolio.v1', JSON.stringify({
        period: '2026-12-11', currency: 'USD', holdings, net: 2550, daily: null, unrealized: 300, realized: null,
        cash: 0, buyingPower: null, available: null, excess: null, margin: null
      }))
      window.sends = 0
      window.items = []
      window.audio = []
      window.flutter_inappwebview = {
        async callHandler(_, request) {
          const { method, data } = JSON.parse(request)
          if (method === 'audioControl') {
            window.audio.push(data.isOpen)
            if (data.isOpen) await new Promise(resolve => { window.openMic = resolve })
            return true
          }
          if (/PageContainer|Upgrade|ImageRaw/.test(method)) window.sends++
          if (method === 'textContainerUpgrade') window.texts += ' ' + data.content
          if (method === 'createStartUpPageContainer' || method === 'rebuildPageContainer') {
            window.rebuilds = (window.rebuilds ?? 0) + 1
            window.items = data.listObject?.[0]?.itemContainer.itemName ?? []
            window.texts = (data.textObject ?? []).map(part => part.content).join(' ')
          }
          return method === 'createStartUpPageContainer' || method === 'updateImageRawData' ? 0 : true
        }
      }
    })
    let stream
    let historyDelay = 0
    let historyFails = false
    let quoteAge = 0
    await page.routeWebSocket('wss://ws.finnhub.io/**', ws => { stream = ws })
    await page.routeWebSocket('wss://api.deepgram.com/**', () => {})
    await page.route(/^https:/, async route => {
      const url = new URL(route.request().url())
      if (url.hostname === 'finnhub.io') {
        const now = await page.evaluate(() => Date.now())
        return route.fulfill({ json: { c: 120, pc: 118, t: Math.floor(now / 1000) - quoteAge } }).catch(() => {})
      }
      const symbol = url.pathname.split('/')[4]
      if (!url.pathname.endsWith('/history')) {
        return route.fulfill({ json: { data: { symbol, price: '30', previous_close: '29', currency: 'USD' } } })
      }
      if (historyFails) return route.abort()
      if (historyDelay) await new Promise(resolve => setTimeout(resolve, historyDelay))
      const start = Date.UTC(2026, 11, 1)
      return route.fulfill({ json: { data: { currency: 'USD', symbol, timeframe: url.searchParams.get('timeframe'),
        bars: Array.from({ length: 200 }, (_, i) => ({
          timestamp: new Date(start + i * 900000).toISOString(), open: 140, close: 141, high: 142, low: 139
        })) } } }).catch(() => {})
    })
    const send = (type, eventType, index = 0) => page.evaluate(args => window.EvenAppBridge.handleEvenHubEventChanged(args),
      { type, jsonData: { eventType, currentSelectItemIndex: index } })
    const items = () => page.evaluate(() => window.items)
    const shows = label => page.waitForFunction(wanted => window.items.some(item => item.startsWith(wanted)), label)
    async function choose(label) {
      const index = (await items()).findIndex(item => item.startsWith(label))
      assert.notEqual(index, -1, 'Missing ' + label + ' in ' + await items())
      await send('listEvent', 0, index)
    }
    async function back() {
      await page.waitForTimeout(320)
      await send((await items()).length ? 'listEvent' : 'textEvent', 3)
    }
    async function setHidden(hidden) {
      await page.evaluate(value => {
        window.__hidden = value
        document.dispatchEvent(new Event('visibilitychange'))
      }, hidden)
    }

    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForSelector('main:not([inert])')
    await shows('Holdings')

    // Leaving a quote on the phone must not strand the glasses on it.
    await choose('Holdings')
    await shows('MSFT')
    await choose('MSFT')
    await page.waitForFunction(() => !window.items.length && window.texts.includes('MSFT'))
    await page.click('[value="portfolio"]')
    await shows('Exit…')

    // Reopening the phone app keeps the chart on the glasses while a slow refresh runs.
    await choose('Holdings')
    await shows('MSFT')
    await choose('MSFT')
    await page.waitForFunction(() => window.texts.includes('MSFT') && document.querySelector('#fullSymbol').textContent === 'MSFT')
    await send('textEvent', 0)
    await shows('Show chart')
    await choose('Show chart')
    await page.waitForFunction(() => document.querySelector('#device').textContent === 'G2 · sent')
    await page.evaluate(() => { window.plotted = document.querySelector('#plot canvas') })
    historyDelay = 400
    await setHidden(true)
    let sends = await page.evaluate(() => window.sends)
    await setHidden(false)
    await page.waitForTimeout(900)
    assert.equal(await page.evaluate(() => window.sends), sends, 'unchanged bars need nothing sent to the glasses')
    assert.equal(await page.evaluate(() => window.plotted.isConnected), true, 'an unchanged phone chart keeps its pan and zoom')

    // A failed refresh keeps the last good chart and says so on the phone.
    historyDelay = 0
    historyFails = true
    await page.clock.install()
    await page.clock.fastForward(61_000)
    await setHidden(true)
    await setHidden(false)
    await page.waitForFunction(() => document.querySelector('#error').textContent)
    assert.equal(await page.evaluate(() => window.sends), sends)
    assert.equal(await page.locator('#native').isVisible(), true)
    historyFails = false
    await page.clock.resume()

    // Live prices must not rebuild an open list: that moves the highlight back to the first row.
    await page.click('[value="portfolio"]')
    await shows('Exit…')
    await page.click('#prices summary')
    await page.fill('#priceKey', 'test-only')
    await page.click('#connectPrices')
    await page.waitForFunction(() => document.querySelector('#priceStatus').textContent.includes('5/5 recent'), undefined, { timeout: 12000 })
    await choose('Holdings')
    await shows('MSFT')
    const rebuilds = await page.evaluate(() => window.rebuilds)
    const rows = await page.evaluateHandle(() => [...document.querySelectorAll('#positions .position')])
    await page.locator('#positions .position').nth(1).locator('> button').focus()
    stream.send(JSON.stringify({ type: 'trade', data: [{ s: 'AMD', p: 150, t: await page.evaluate(() => Date.now()) }] }))
    await page.waitForFunction(() => document.querySelector('#positions').textContent.includes('750.00'))
    assert.equal(await page.evaluate(() => window.rebuilds), rebuilds)
    // On the phone only the row that moved is replaced.
    assert.deepEqual(await rows.evaluate(before => [...document.querySelectorAll('#positions .position')].map((row, i) => row === before[i])),
      [true, false, true, true, true])
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Chart for AMD')
    await back()
    await choose('Holdings')
    await shows('AMD')
    assert.match((await items())[1], /\$750/, 'reopening the list shows the new price')
    await back()

    // A live price that has gone stale gives way to the downloaded bars, even when a refresh fails.
    await choose('Holdings')
    await shows('MSFT')
    await choose('MSFT')
    await page.waitForFunction(() => /FINNHUB/i.test(window.texts))
    historyFails = true
    quoteAge = 4000
    await setHidden(true)
    await page.clock.fastForward(3_600_000)
    await setHidden(false)
    await page.waitForFunction(() => window.texts.includes('MSFT') && !/FINNHUB/i.test(window.texts), undefined, { timeout: 15000 })
    historyFails = false
    quoteAge = 0
    await back()
    await shows('MSFT')
    await back()
    await shows('Exit…')

    // Double tap while the microphone is still opening cancels voice for good.
    await page.click('#voice summary')
    await page.fill('#voiceKey', 'dg-test')
    await page.click('#connectVoice')
    await shows('Voice search')
    await choose('Voice search')
    await page.waitForFunction(() => window.openMic)
    await back()
    await shows('Exit…')
    await page.evaluate(() => window.openMic())
    await page.waitForTimeout(300)
    assert.ok((await items()).includes('Exit…'), 'Home stays: ' + await items())
    assert.equal(await page.evaluate(() => window.audio.at(-1)), false, 'the microphone is closed again')

    // Two quick taps on Add while a ticker is verified add the shares once.
    await page.click('#addPosition summary')
    await page.fill('#holdingSymbol', 'KMI')
    await page.fill('#holdingQuantity', '10')
    await page.fill('#holdingPrice', '30')
    await page.evaluate(() => { const add = document.querySelector('#submitHolding'); add.click(); add.click() })
    await page.waitForFunction(() => document.querySelector('#positions').textContent.includes('KMI'))
    assert.match(await page.locator('#positions .position', { hasText: 'KMI' }).textContent(), /10 ×/)

    assert.deepEqual(errors, [])
    console.log('Phone returns, slow and failed refreshes, live ticks, voice cancel and double adds passed.')
  } finally {
    await browser.close()
  }
}

check().catch(error => { console.error(error); process.exitCode = 1 })
