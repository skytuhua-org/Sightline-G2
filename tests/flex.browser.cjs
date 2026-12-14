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
      requests.push(new URL(route.request().url()))
      const body = responses.shift()
      return body ? route.fulfill({ body, contentType: 'text/plain', headers: { 'Access-Control-Allow-Origin': '*' } }) : route.abort()
    })
    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    async function sync() {
      await page.click('#flex summary')
      await page.fill('#flexQuery', '12345')
      await page.fill('#flexToken', token)
      await page.click('#syncFlex')
      assert.equal(await page.inputValue('#flexToken'), '')
    }
    await sync()
    // Returning to an empty portfolio during the first sync must not cancel it.
    await page.waitForFunction(() => window.g2Title && window.EvenAppBridge)
    await page.evaluate(() => window.EvenAppBridge.handleEvenHubEventChanged({
      type: 'listEvent', jsonData: { eventType: 3, currentSelectItemIndex: 0 }
    }))
    await page.waitForFunction(() => window.g2Title.includes('No IBKR portfolio'))
    await page.waitForSelector('#positions .position')
    assert.match(await page.textContent('#portfolioNote'), /2026-12-11/)
    assert.match(await page.textContent('#balances'), /12,345/)
    assert.match(await page.textContent('#positions'), /AAPL/)
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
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
    await page.setInputFiles('#statement', { name: 'report.xml', mimeType: 'application/xml', buffer: Buffer.from(report) })
    await page.waitForSelector('#positions .position')
    console.log('Flex sync, pending report, blocked origin, invalid report and file fallback passed.')
  } finally {
    await browser.close()
  }
}
test().catch(error => { console.error(error); process.exitCode = 1 })
