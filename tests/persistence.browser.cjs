// Quit and reopen the app against a mock of the Even phone app's own storage.
// Each launch gets an empty WebView localStorage, which Even does not promise to keep.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

const url = process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201'
const defaults = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'SPY', 'QQQ', 'IWM']
const csv = 'Symbol,Description,Quantity,Price,Market Value\nPLTR,Palantir,3,100,300\nCOST,Costco,2,900,1800\n'

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  const errors = []

  // One run of the app. `phone` is what the Even app keeps between runs.
  async function launch(phone, { webview = {}, hostDelay = 0, writes = true, reads = true, pages = true } = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', error => errors.push(error.message))
    await page.exposeFunction('phoneStorage', (method, { key, value }) => {
      if (method === 'getLocalStorage') return reads ? phone.get(key) ?? '' : new Promise(() => {})
      if (writes) phone.set(key, value)
      return writes
    })
    await page.addInitScript(({ webview, hostDelay, pages }) => {
      for (const [key, value] of Object.entries(webview)) localStorage.setItem(key, value)
      const host = {
        async callHandler(_, request) {
          const { method, data } = JSON.parse(request)
          if (method.endsWith('LocalStorage')) return window.phoneStorage(method, data)
          if (!pages) return new Promise(() => {})
          if (method === 'createStartUpPageContainer' || method === 'rebuildPageContainer') {
            window.g2Texts = (data.textObject ?? []).map(part => part.content).join(' ')
            window.g2Items = data.listObject?.[0]?.itemContainer?.itemName ?? []
          }
          return method === 'createStartUpPageContainer' || method === 'updateImageRawData' ? 0 : true
        }
      }
      setTimeout(() => { window.flutter_inappwebview = host }, hostDelay)
      if (!hostDelay) window.flutter_inappwebview = host
    }, { webview, hostDelay, pages })
    await page.route(/^https:/, route => {
      const target = new URL(route.request().url())
      if (target.hostname !== 'fintable.io') return route.abort()
      if (target.pathname.endsWith('/prices')) {
        return route.fulfill({ json: { data: target.searchParams.get('symbols').split(',').map((symbol, i) => ({
          symbol, currency: 'USD', price: String(101 + i), previous_close: '100', trading_day: '2026-12-24'
        })) } })
      }
      const now = Math.floor(Date.now() / 60000) * 60
      const minutes = { '1min': 1, '15min': 15, '1hour': 60, '1day': 1440 }[target.searchParams.get('timeframe')]
      return route.fulfill({ json: { data: {
        currency: 'USD', symbol: target.pathname.split('/')[4], timeframe: target.searchParams.get('timeframe'),
        bars: Array.from({ length: 300 }, (_, i) => ({
          timestamp: new Date((now - (299 - i) * minutes * 60) * 1000).toISOString(),
          open: '140', close: '141', high: '142', low: '139', volume: '10'
        }))
      } } })
    })
    await page.goto(url)
    await page.waitForSelector('main:not([inert])')
    return {
      page,
      symbols: () => page.locator('.position summary strong:first-child').evaluateAll(nodes =>
        nodes.filter(node => node.parentElement === node.closest('summary').firstElementChild).map(node => node.textContent)),
      note: () => page.textContent('#portfolioNote'),
      importCsv: () => page.setInputFiles('#statement', { name: 'positions.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }),
      sees: symbol => page.waitForFunction(wanted => document.querySelector('#positions').textContent.includes(wanted), symbol),
      quit: () => context.close()
    }
  }

  async function until(condition, label) {
    for (let i = 0; i < 100; i++) {
      if (condition()) return
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    throw Error('Timed out waiting for ' + label)
  }

  try {
    const phone = new Map()

    // First run: no portfolio of their own, so the default companies are shown and never saved.
    let app = await launch(phone)
    await app.sees('IWM')
    assert.deepEqual(await app.symbols(), defaults)
    await app.page.waitForFunction(() => document.querySelector('#balances').textContent.includes('1,055'))
    assert.match(await app.note(), /Default portfolio/)
    assert.equal(await app.page.locator('#clearStatement').isVisible(), false)
    assert.equal(await app.page.locator('#importHelp').isVisible(), true)
    await app.page.waitForFunction(() => window.g2Items?.includes('Holdings') && /default portfolio/i.test(window.g2Texts))
    assert.equal(await app.page.locator('#rememberPortfolio').isChecked(), true, 'saving is on unless switched off')

    // Import, add a favorite and an alert, change the chart, then quit without touching the checkbox.
    await app.importCsv()
    await app.sees('PLTR')
    assert.deepEqual(await app.symbols(), ['PLTR', 'COST'], 'an import replaces the default portfolio')
    await app.page.click('[value="market"]')
    await app.page.fill('#query', 'Tesla')
    await app.page.press('#query', 'Enter')
    await app.page.waitForFunction(() => document.querySelector('#fullSymbol').textContent === 'TSLA')
    await app.page.click('#favorite')
    await app.page.click('#bell')
    await app.page.fill('.price-alerts input', '9999')
    await app.page.click('.price-alerts .primary')
    await app.page.click('#period button[value="1M"]')
    await until(() => /"range":"1M"/.test(phone.get('lastChart') ?? ''), 'the chart to be saved')
    await app.quit()

    app = await launch(phone)
    await app.sees('PLTR')
    assert.deepEqual(await app.symbols(), ['PLTR', 'COST'], 'the imported portfolio survives quitting the app')
    await app.page.click('[value="overview"]')
    await app.page.waitForSelector('.favorites li')
    assert.match(await app.page.textContent('.favorites ol'), /TSLA/)
    await app.page.click('[value="market"]')
    await app.page.waitForFunction(() => document.querySelector('#fullSymbol').textContent === 'TSLA')
    assert.equal(await app.page.getAttribute('#period button[value="1M"]', 'aria-pressed'), 'true')
    await app.page.click('#bell')
    assert.match(await app.page.textContent('.price-alerts ul'), /TSLA ≥ \$9999/)

    // Clearing goes back to the default portfolio and stays cleared.
    await app.page.click('[value="portfolio"]')
    await app.page.click('#clearStatement')
    await app.page.click('#clearStatement')
    await app.sees('IWM')
    await until(() => phone.get('sightline.portfolio.v1') === 'null', 'the cleared portfolio to be saved')
    await app.quit()
    app = await launch(phone, { webview: { 'sightline.portfolio.v1': JSON.stringify({ stale: true }) } })
    await app.sees('IWM')
    assert.deepEqual(await app.symbols(), defaults)

    // Opting out is remembered too, and keeps positions off the phone.
    await app.page.uncheck('#rememberPortfolio')
    await app.importCsv()
    await app.sees('PLTR')
    await until(() => phone.get('sightline.portfolio.remember') === 'off', 'the opt-out to be saved')
    assert.doesNotMatch(JSON.stringify([...phone]), /PLTR/)
    await app.quit()
    app = await launch(phone)
    await app.sees('IWM')
    assert.equal(await app.page.locator('#rememberPortfolio').isChecked(), false)
    await app.quit()

    // A portfolio saved by an older version only in the WebView moves to the phone app's storage.
    const saved = JSON.stringify({ period: '2026-12-11', currency: 'USD', net: 300, daily: null, unrealized: null,
      realized: null, cash: null, buyingPower: null, available: null, excess: null, margin: null,
      holdings: [{ symbol: 'PLTR', name: 'Palantir', currency: 'USD', quantity: 3, price: 100, value: 300,
        average: null, unrealized: null, realized: null }] })
    const upgraded = new Map()
    app = await launch(upgraded, { webview: { 'sightline.portfolio.v1': saved } })
    await app.sees('PLTR')
    await until(() => upgraded.get('sightline.portfolio.v1') === saved, 'the older portfolio to move')
    await app.quit()

    // The phone app can attach after the page starts. Its data must still win over an empty start.
    app = await launch(upgraded, { hostDelay: 400 })
    await app.sees('PLTR')
    await app.quit()

    // A write that never reached the phone app is newer than its copy, so the WebView copy wins once.
    app = await launch(upgraded, { webview: {
      'sightline.portfolio.v1': saved.replaceAll('PLTR', 'COST'), 'sightline.portfolio.v1.unsent': '1'
    } })
    await app.sees('COST')
    await until(() => upgraded.get('sightline.portfolio.v1').includes('COST'), 'the unsent portfolio to be sent')
    await app.quit()

    // Refused writes are reported, not hidden.
    app = await launch(new Map(), { writes: false })
    await app.importCsv()
    await app.sees('PLTR')
    await app.page.waitForFunction(() => /not saved/i.test(document.querySelector('#portfolioNote').textContent))
    await app.quit()

    // If saved data cannot be read, the app still opens and never overwrites what it could not read.
    const unreadable = new Map([['sightline.favorites', '[{"provider":"stock","symbol":"AMD"}]']])
    app = await launch(unreadable, { reads: false })
    await app.page.click('[value="market"]')
    await app.page.waitForFunction(() => document.querySelector('#fullSymbol').textContent)
    await app.page.click('#favorite')
    await app.page.waitForTimeout(200)
    assert.match(unreadable.get('sightline.favorites'), /AMD/)
    await app.quit()

    // An import made in such a session is newer than the unread portfolio, so it must win next time.
    const slow = new Map([['sightline.portfolio.v1', saved]])
    app = await launch(slow, { reads: false })
    assert.match(await app.note(), /could not be read/i)
    await app.importCsv()
    await app.sees('COST')
    const webview = await app.page.evaluate(() => ({ ...localStorage }))
    await app.quit()
    app = await launch(slow, { webview })
    await app.sees('COST')
    await until(() => slow.get('sightline.portfolio.v1').includes('COST'), 'the import to reach the phone app')
    await app.quit()

    // Glasses that stop answering must not hold up saving.
    const stuck = new Map()
    app = await launch(stuck, { pages: false })
    await app.importCsv()
    await app.sees('PLTR')
    await until(() => /PLTR/.test(stuck.get('sightline.portfolio.v1') ?? ''), 'the import to be saved past stuck glasses')
    await app.page.waitForFunction(() => !/Saving/.test(document.querySelector('#portfolioNote').textContent))
    await app.quit()

    assert.deepEqual(errors, [])
    console.log('Portfolio, favorites, alerts and chart survive a relaunch; default portfolio, opt-out and failures passed.')
  } finally {
    await browser.close()
  }
}

check().catch(error => { console.error(error); process.exitCode = 1 })
