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
    assert.deepEqual(await page.locator('#mode button').evaluateAll(nodes => nodes.map(n => n.value)),
      ['portfolio', 'market', 'overview', 'image'])
    assert.equal(await page.locator('#gateway,#pairing,#tab,#share,#speak,[value="ibkr"]').count(), 0)
    const fits = async () => assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    await fits()
    await page.click('[value="market"]')
    await page.fill('#query', 'Apple')
    await page.press('#query', 'Enter')
    await page.waitForFunction(() => document.querySelector('#fullSymbol').textContent === 'AAPL')
    await fits()
    assert.equal(await page.locator('#providers').count(), 0)
    assert.deepEqual(await page.locator('#interval button').allTextContents(), ['1m', '5m', '15m', '1h', '1D'])
    await page.fill('#query', 'Bitcoin')
    await page.press('#query', 'Enter')
    await page.waitForSelector('#searchStatus:not(:empty)')
    assert.equal(await page.textContent('#fullSymbol'), 'AAPL')
    await page.click('[value="overview"]')
    await page.waitForSelector('#indices button')
    await fits()
    await page.click('[value="image"]')
    await page.setInputFiles('#file', 'docs/g2-quote.png')
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Static image')
    await fits()
    await page.click('[value="portfolio"]')
    await page.waitForSelector('#flex summary')
    assert.deepEqual(errors, [])
    console.log('Phone startup, stock-only search, overview, snapshot, navigation and network checks passed.')
  } finally { await browser.close() }
}
check().catch(e => { console.error(e); process.exitCode = 1 })
