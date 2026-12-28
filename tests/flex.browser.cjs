// Run against the standalone build with Playwright and Chromium. No IBKR account required.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const report = `<FlexQueryResponse><FlexStatements><FlexStatement toDate="20261211">
<AccountInformation currency="USD"/>
<EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="20261211" total="12345" cash="1500"/></EquitySummaryInBase>
<OpenPositions><OpenPosition symbol="AAPL" currency="USD" assetCategory="STK" listingExchange="NASDAQ"
reportDate="20261211" levelOfDetail="SUMMARY" position="4.5" markPrice="230" positionValue="1035"
costBasisPrice="210" fifoPnlUnrealized="90"/></OpenPositions></FlexStatement></FlexStatements></FlexQueryResponse>`
const token = '123456789012345678901234'

async function test() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(12000)
    await page.addInitScript(() => {
      window.flutter_inappwebview = {
        async callHandler(_, request) {
          const { method, data } = JSON.parse(request)
          if (method === 'createStartUpPageContainer' || method === 'rebuildPageContainer') {
            window.g2Title = data.textObject[0].content
          }
          return method === 'createStartUpPageContainer' ? 0 : true
        }
      }
    })
    const requests = []
    const responses = [
      '<Response><ErrorCode>1020</ErrorCode></Response>',
      '<Response><ReferenceCode>8877</ReferenceCode><Url>https://example.org</Url></Response>',
      '<Response><ErrorCode>1019</ErrorCode></Response>', report
    ]
    await page.route(/^https:/, route => {
      const url = new URL(route.request().url())
      if (url.hostname === 'fintable.io') return route.abort()
      requests.push(url)
      const body = responses.shift()
      return body ? route.fulfill({ body, contentType: 'text/plain', headers: { 'Access-Control-Allow-Origin': '*' } }) : route.abort()
    })
    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForSelector('main:not([inert])')
    const flexCopy = (await page.locator('#flex').textContent()).replace(/\s+/g, ' ')
    assert.match(flexCopy, /successful sync replaces the portfolio saved on this device/i)
    assert.match(flexCopy, /Never enter your IBKR password/i)
    assert.match(flexCopy, /token goes directly to IBKR and is not saved/i)
    async function sync() {
      await page.click('#flex summary')
      await page.fill('#flexQuery', '12345')
      await page.fill('#flexToken', token)
      await page.click('#syncFlex')
      assert.equal(await page.inputValue('#flexToken'), '')
    }
    await sync()
    // Opening and cancelling exit from Home during the first sync must not cancel it.
    await page.waitForFunction(() => window.g2Title && window.EvenAppBridge)
    await page.evaluate(() => window.EvenAppBridge.handleEvenHubEventChanged({
      type: 'listEvent', jsonData: { eventType: 3, currentSelectItemIndex: 0 }
    }))
    // The system exit dialog sends ENTER when it opens and EXIT when it is declined.
    for (const eventType of [4, 5]) {
      await page.evaluate(eventType => window.EvenAppBridge.handleEvenHubEventChanged({
        type: 'sysEvent', jsonData: { eventType }
      }), eventType)
    }
    await page.waitForFunction(() => document.querySelector('#portfolioNote').textContent.includes('IBKR Flex snapshot'))
    assert.match(await page.textContent('#portfolioNote'), /IBKR Flex snapshot/)
    assert.match(await page.textContent('#portfolioNote'), /2026-12-11/)
    assert.match(await page.textContent('#balances'), /12,345/)
    assert.match(await page.textContent('#positions'), /AAPL/)
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
    const savedPortfolio = await page.evaluate(() => JSON.parse(localStorage.getItem('sightline.portfolio.v1')))
    assert.equal(savedPortfolio.source.label, 'IBKR Flex snapshot')
    const saved = await page.evaluate(() => JSON.stringify(localStorage))
    assert.ok(!saved.includes(token))
    assert.equal(requests.length, 4)
    assert.ok(requests.every(url => url.origin === 'https://ndcdyn.interactivebrokers.com'))
    assert.deepEqual(requests.map(url => url.searchParams.get('q')), [null, '12345', '8877', '8877'])
    await sync()
    await page.waitForFunction(() => document.querySelector('#flexStatus').textContent.includes('Cannot reach'))
    assert.equal(requests.length, 5)
    assert.equal(requests.at(-1).searchParams.has('t'), false)
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), saved)
    await page.setInputFiles('#statement', { name: 'report.xml', mimeType: 'application/xml', buffer: Buffer.from(report.replace('SUMMARY', 'LOT')) })
    await page.waitForFunction(() => document.querySelector('#portfolioNote').textContent.includes('single-account'))
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), saved)
    await page.click('#clearStatement')
    await page.click('#clearStatement')
    await page.setInputFiles('#statement', { name: 'report.xml', mimeType: 'application/xml', buffer: Buffer.from(report) })
    await page.waitForFunction(() => document.querySelector('#portfolioNote').textContent.includes('IBKR Flex snapshot'))
    assert.match(await page.textContent('#portfolioNote'), /IBKR Flex snapshot/)

    // The outer sync deadline is the configured 90 seconds, not the old 45 second cutoff.
    const timed = await browser.newPage({ viewport: { width: 390, height: 844 } })
    timed.setDefaultTimeout(10000)
    await timed.clock.install({ time: new Date('2026-12-15T11:59:00Z') })
    await timed.addInitScript(() => {
      window.flutter_inappwebview = {
        async callHandler(_, request) {
          return JSON.parse(request).method === 'createStartUpPageContainer' ? 0 : true
        }
      }
    })
    await timed.route(/^https:/, () => new Promise(() => {}))
    await timed.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await timed.waitForSelector('main:not([inert])')
    await timed.click('#flex summary')
    await timed.fill('#flexQuery', '12345')
    await timed.fill('#flexToken', token)
    await timed.clock.pauseAt(new Date('2026-12-15T12:00:00Z'))
    await timed.evaluate(() => document.querySelector('#syncFlex').click())
    await timed.clock.runFor(89999)
    assert.doesNotMatch(await timed.textContent('#flexStatus'), /timed out/i)
    await timed.clock.runFor(1)
    await timed.waitForFunction(() => document.querySelector('#flexStatus').textContent.includes('timed out'))
    await timed.close()
    console.log('Flex sync, pending report, blocked origin, invalid report, file fallback and 90s deadline passed.')
  } finally {
    await browser.close()
  }
}
test().catch(error => { console.error(error); process.exitCode = 1 })
