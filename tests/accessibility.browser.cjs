// Phone accessibility measurements against the standalone build. External prices are synthetic.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

const symbols = ['AAPL', 'MSFT', 'NVDA', 'AMD', 'TSLA']


function channel(value) {
  const c = value / 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}
function parseColor(value) {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i)
  if (hex) return [0, 2, 4].map(index => parseInt(hex[1].slice(index, index + 2), 16))
  const rgb = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (rgb) return rgb.slice(1, 4).map(Number)
  throw Error('Unsupported color ' + value)
}
function contrast(first, second) {
  const luminance = color => {
    const [r, g, b] = parseColor(color).map(channel)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [high, low] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (high + 0.05) / (low + 0.05)
}

async function measure(page, selector) {
  return page.locator(selector).evaluateAll(nodes => nodes
    .filter(node => {
      const style = getComputedStyle(node)
      return style.display !== 'none' && style.visibility !== 'hidden'
    })
    .map(node => {
      const box = node.getBoundingClientRect()
      return { width: box.width, height: box.height, text: node.textContent.trim() }
    })
    .filter(box => box.width > 0 && box.height > 0))
}

async function assertTargetHeights(page, selector) {
  const boxes = await measure(page, selector)
  assert.ok(boxes.length, 'Expected visible ' + selector)
  for (const box of boxes) assert.ok(box.height >= 44, `${selector} height ${box.height}px below 44px`)
}

async function assertTargetWidths(page, selector) {
  const boxes = await measure(page, selector)
  assert.ok(boxes.length, 'Expected visible ' + selector)
  for (const box of boxes) assert.ok(box.width >= 44, `${selector} width ${box.width}px below 44px`)
}

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true })
    const errors = []
    const consoleErrors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    page.setDefaultTimeout(10000)
    const now = Math.floor(Date.now() / 1000)
    await page.addInitScript((symbols => {
      localStorage.setItem('sightline.portfolio.v1', JSON.stringify({
        period: '2026-12-11', currency: 'USD',
        holdings: symbols.map((symbol, index) => ({
          symbol, name: symbol + ' Inc', assetClass: 'STK', exchange: 'NASDAQ', currency: 'USD',
          quantity: 2, price: 200 + index, average: 180 + index, value: 400 + index * 2,
          unrealized: 40, realized: null
        })),
        cash: 100, net: 1000, realized: null, daily: null, unrealized: null,
        available: null, margin: null, buyingPower: null, excess: null
      }))
    }), symbols)
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.hostname === '127.0.0.1') return route.continue()
      if (url.hostname === 'fintable.io') return route.fulfill({ json: { data: {
        currency: 'USD', symbol: url.pathname.split('/')[4], timeframe: url.searchParams.get('timeframe'),
        bars: Array.from({ length: 48 }, (_, i) => ({ timestamp: new Date((now - (47 - i) * 900) * 1000).toISOString(),
          open: '140', close: '141', high: '142', low: '139' }))
      } } })
      return route.abort()
    })
    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForSelector('main:not([inert])')

    assert.equal(await page.locator('#notice').evaluate(node => ({
      hidden: node.hidden, display: getComputedStyle(node).display,
      box: node.getBoundingClientRect().width + 'x' + node.getBoundingClientRect().height
    })).then(result => result.hidden && result.display === 'none' && result.box === '0x0'), true)

    const skip = await page.locator('.skip').evaluate(node => {
      const style = getComputedStyle(node)
      return { padding: parseFloat(style.paddingLeft), zIndex: Number(style.zIndex) || 0, border: parseFloat(style.borderWidth) }
    })
    assert.ok(skip.padding >= 8, 'skip link needs visible padding')
    assert.ok(skip.zIndex >= 10, 'skip link must layer above the header')
    assert.ok(skip.border >= 1, 'skip link needs a visible border')

    await page.click('[value="market"]')
    await page.fill('#query', 'Apple')
    await page.press('#query', 'Enter')
    await page.waitForFunction(() => document.querySelector('#fullSymbol').textContent === 'AAPL')
    await assertTargetHeights(page, '#query')
    await page.click('#favorite')
    const favorite = await page.locator('#favorite').evaluate(node => ({
      background: getComputedStyle(node).backgroundColor,
      icon: getComputedStyle(node.querySelector('svg')).fill
    }))
    assert.ok(contrast(favorite.icon, favorite.background) >= 3, 'favorite pressed icon below WCAG non-text contrast')

    for (const width of [375, 360, 320]) {
      await page.setViewportSize({ width, height: 812 })
      await page.waitForTimeout(50)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow at ' + width)
      await assertTargetWidths(page, '#period button')
      await assertTargetWidths(page, '#zoomControls button')
      await assertTargetWidths(page, '#style button')
    }

    await page.setViewportSize({ width: 375, height: 812 })
    await page.click('[value="portfolio"]')
    await page.waitForSelector('#filterLabel:not([hidden])')
    assert.match(await page.evaluate(() => document.querySelector('#filter').labels?.[0]?.textContent || ''), /Filter positions/)
    assert.match(await page.evaluate(() => document.querySelector('#csv').labels?.[0]?.textContent || ''), /Portfolio CSV text/)
    const chevron = await page.locator('.position summary div:first-child strong').first().evaluate(node => getComputedStyle(node, '::after').borderColor)
    assert.ok(contrast(chevron, '#ffffff') >= 3, 'positions disclosure chevron below WCAG non-text contrast')
    const positive = await page.evaluate(() => ({
      text: getComputedStyle(document.documentElement).getPropertyValue('--positive'),
      background: getComputedStyle(document.documentElement).getPropertyValue('--positive-bg')
    }))
    assert.ok(contrast(positive.text, '#ffffff') >= 4.5, 'positive text on white below WCAG AA')
    assert.ok(contrast(positive.text, positive.background) >= 4.5, 'positive text on positive background below WCAG AA')
    const muted = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--muted'))
    assert.ok(contrast(muted, '#ffffff') >= 4.5, 'muted text on white below WCAG AA')
    assert.ok(contrast(muted, '#eef0f4') >= 4.5, 'muted text on soft background below WCAG AA')
    const placeholder = await page.locator('#filter').evaluate(node => getComputedStyle(node, '::placeholder').color)
    assert.ok(contrast(placeholder, '#ffffff') >= 4.5, 'placeholder contrast below WCAG AA')
    await assertTargetHeights(page, '#filter')
    const checkboxBox = await page.locator('#rememberPortfolio').evaluate(node => node.getBoundingClientRect())
    assert.ok(checkboxBox.width >= 20 && checkboxBox.height >= 20, 'checkbox visual control is too small')
    await assertTargetHeights(page, '#flex summary, #prices summary, #voice summary, #addPosition summary')
    await page.locator('.position button').first().click()
    await page.waitForSelector('#market:not([hidden])')
    assert.equal(await page.locator('#basisToggle, #basis').count(), 0)

    // Alert announcements use a persistent exposed live region, expose their dismiss
    // action, and restore focus instead of dropping keyboard users back to <body>.
    await page.click('#bell')
    const alertAdd = await page.locator('.price-alerts form button').elementHandle()
    await page.fill('.price-alerts input', '140')
    await page.press('.price-alerts input', 'Enter')
    await page.waitForSelector('#notice', { state: 'visible' })
    assert.equal(await page.locator('#noticeStatus[role="status"][aria-live="polite"]').count(), 1)
    assert.match(await page.locator('#noticeStatus').textContent(), /AAPL reached \$141/)
    assert.match(await page.locator('#notice').evaluate(node => node.getAttribute('aria-label') || node.textContent), /dismiss/i)

    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'notice')
    await page.press('#notice', 'Enter')
    await page.waitForFunction(() => {
      const notice = document.querySelector('#notice')
      return notice.hidden && getComputedStyle(notice).display === 'none' &&
        notice.getBoundingClientRect().width === 0 && notice.getBoundingClientRect().height === 0
    })
    assert.equal(await page.evaluate(button => document.activeElement === button, alertAdd), true)

    // Static markup agrees with the scripted startup mode even before JavaScript runs.
    const staticPage = await browser.newPage({ javaScriptEnabled: false })
    await staticPage.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    assert.equal(await staticPage.locator('#portfolio').evaluate(node => node.hidden), false)
    assert.equal(await staticPage.locator('#market').evaluate(node => node.hidden), true)
    assert.equal(await staticPage.locator('#heading').textContent(), 'Portfolio')
    assert.equal(await staticPage.locator('#device').textContent(), 'G2 not connected')
    assert.deepEqual(await staticPage.locator('#gestures dt').allTextContents(), ['Swipe', 'Tap', 'Double tap', 'Hold'])
    assert.equal(await staticPage.locator('#swipeHint').textContent(), 'Review holdings')
    assert.equal(await staticPage.locator('#tapHint').textContent(), 'Menu or holding quote')
    const footer = await staticPage.locator('footer').textContent()
    assert.match(footer, /Estimates only · Not investment advice/)
    assert.match(footer, /Copyright \(c\) 2025 TradingView, Inc\./)
    assert.equal(await staticPage.locator('footer a[href="https://github.com/skytuhua-org/Sightline-G2/issues"]').count(), 1)
    assert.equal(await staticPage.locator('#flexToken').getAttribute('inputmode'), null)
    assert.equal(await staticPage.locator('#basisToggle, #basis').count(), 0)
    assert.equal(await staticPage.locator('#query').getAttribute('aria-label'), 'US stock or ETF')
    assert.equal(await staticPage.locator('#query').getAttribute('placeholder'), 'Search US stock or ETF…')
    assert.equal(await staticPage.locator('#priceStatus').getAttribute('role'), null, 'changing quote detail must not be one continuous live region')
    assert.equal(await staticPage.locator('#priceStatusState').getAttribute('role'), 'status')
    assert.equal(await staticPage.locator('#priceStatusDetail').count(), 1)
    const csp = await staticPage.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
    assert.ok(csp, 'strict Content-Security-Policy meta is present')
    for (const required of [
      "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:",
      "font-src 'self'", 'https://fintable.io', 'https://finnhub.io', 'wss://ws.finnhub.io',
      'https://ndcdyn.interactivebrokers.com', 'wss://api.deepgram.com', "base-uri 'none'", "form-action 'none'"
    ]) assert.ok(csp.includes(required), 'CSP missing ' + required)
    assert.equal(csp.includes('frame-ancestors'), false, 'frame-ancestors is ignored in meta CSP and must not be present')
    await staticPage.close()

    assert.deepEqual(errors, [])
    assert.deepEqual(consoleErrors, [], 'CSP/browser console errors')
    console.log('Phone accessibility targets, announcements, focus restore, hidden state and narrow layouts passed.')
  } finally {
    await browser.close()
  }
}

check().catch(error => { console.error(error); process.exitCode = 1 })
