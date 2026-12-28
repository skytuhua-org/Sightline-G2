// Serve dist at 127.0.0.1:5201. External prices are synthetic.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(10000)
    const now = Math.floor(Date.now() / 1000)
    await page.addInitScript(() => {
      if (!localStorage.getItem('sightline.portfolio.v1')) {
        localStorage.setItem('sightline.portfolio.v1', JSON.stringify({
          period: '2026-12-11', accounts: [], selected: '', currency: 'USD',
          holdings: [{ symbol: 'AAPL', name: 'Apple', assetClass: 'STK', exchange: 'NASDAQ', currency: 'USD',
            quantity: 2, price: 200, average: 180, value: 400, unrealized: 40, realized: null, contractId: null }],
          cash: 100, net: 1000, realized: null, daily: null, unrealized: null,
          available: null, margin: null, buyingPower: null, excess: null }))
      }
    })
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.hostname === '127.0.0.1') return route.continue()
      if (url.hostname === 'fintable.io') return route.fulfill({ json: { data: {
        currency: 'USD', symbol: url.pathname.split('/')[4], timeframe: url.searchParams.get('timeframe'),
        bars: Array.from({ length: 48 }, (_, i) => ({ timestamp: new Date((now - (47-i)*900)*1000).toISOString(),
          open: '140', close: '141', high: '142', low: '139' }))
      } } })
      errors.push(url.pathname)
      return route.abort()
    })
    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForSelector('main:not([inert])')
    assert.deepEqual(await page.locator('#mode button').evaluateAll(nodes => nodes.map(n => n.value)),
      ['portfolio', 'market', 'overview', 'image'])
    // Mode navigation exposes exactly one current view and no toggle-button semantics.
    const currentMode = () => page.locator('#mode button').evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-current')))
    assert.deepEqual(await currentMode(), ['true', 'false', 'false', 'false'])
    assert.equal(await page.locator('#mode button[aria-pressed]').count(), 0)
    assert.equal(await page.locator('#gateway,#pairing,#tab,#share,#speak,[value="ibkr"]').count(), 0)
    const fits = async () => assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    await fits()
    // Interactive controls must be at least 44px tall on the phone.
    const heights = async selector => {
      const boxes = await page.locator(selector).evaluateAll(nodes => nodes
        .map(n => n.getBoundingClientRect()).filter(r => r.width && r.height).map(r => [r.width, r.height]))
      assert.ok(boxes.length, 'Expected visible ' + selector)
      for (const [w, h] of boxes) assert.ok(h >= 44, selector + ' height ' + Math.round(h) + 'px below 44px')
      return boxes
    }
    const widths = async selector => {
      for (const [w] of await heights(selector)) assert.ok(w >= 44, selector + ' width ' + Math.round(w) + 'px below 44px')
    }
    await heights('#mode button')
    await page.click('[value="market"]')
    assert.deepEqual(await currentMode(), ['false', 'true', 'false', 'false'])
    await page.fill('#query', 'Apple')
    await page.press('#query', 'Enter')
    await page.waitForFunction(() => document.querySelector('#fullSymbol').textContent === 'AAPL')
    assert.equal(await page.locator('#open').getAttribute('href'), 'https://www.tradingview.com/chart/?symbol=AAPL&interval=15')
    await fits()
    assert.equal(await page.locator('#providers').count(), 0)
    assert.deepEqual(await page.locator('#period button').allTextContents(), ['1D', '5D', '1M', '3M', '6M', '1Y', '5Y'])
    await widths('#lookup button')
    await widths('.segmented button')
    await widths('#favorite, #bell, #expand, #open')
    // Star the chart so the overview renders a favorites row to measure.
    await page.click('#favorite')
    // Price alert notifications must be focusable and keyboard-dismissible.
    await page.click('#bell')
    await page.fill('.price-alerts input', '140')
    await page.click('.price-alerts .primary')
    await page.waitForSelector('#notice', { state: 'visible' })
    assert.equal(await page.locator('#notice').evaluate(n => n.tagName), 'BUTTON')
    await page.focus('#notice')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'notice')
    await page.press('#notice', 'Enter')
    await page.waitForFunction(() => document.querySelector('#notice').hidden)
    // A second notification is also dismissible with Escape without pointer input.
    await page.fill('.price-alerts input', '140')
    await page.click('.price-alerts .primary')
    await page.waitForSelector('#notice', { state: 'visible' })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('#notice').hidden)
    // An alert row that never fires with the synthetic close of 141 stays measurable.
    await page.fill('.price-alerts input', '9999')
    await page.click('.price-alerts .primary')
    await widths('.price-alerts li button')
    await page.click('#bell')
    await page.fill('#query', 'Bitcoin')
    await page.press('#query', 'Enter')
    await page.waitForSelector('#searchStatus:not(:empty)')
    assert.match(await page.textContent('#searchStatus'), /^Enter a US stock or ETF, such as “Apple” or “SPY”\.$/)
    assert.equal(await page.textContent('#fullSymbol'), 'AAPL')
    await page.click('[value="overview"]')
    await page.waitForSelector('#indices button')
    assert.deepEqual(await currentMode(), ['false', 'false', 'true', 'false'])
    await fits()
    await heights('.favorites li button')
    await widths('.favorites .favorite-up, .favorites .favorite-down')
    await page.click('[value="image"]')
    assert.match(await page.textContent('#image'), /Use TradingView’s camera tool\. Snapshots stay on this device\./)
    await page.setInputFiles('#file', 'docs/g2-quote.png')
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Static image')
    await fits()
    await page.click('[value="portfolio"]')
    await page.waitForSelector('#flex summary')
    assert.deepEqual(await currentMode(), ['true', 'false', 'false', 'false'])
    await fits()
    await heights('.position button')
    assert.deepEqual(errors, [])
    console.log('Phone startup, stock-only search, overview, snapshot, navigation and network checks passed.')
  } finally { await browser.close() }
}
check().catch(e => { console.error(e); process.exitCode = 1 })
