// Broker CSV import integration checks against the standalone build. No broker network access.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

const fidelityPositions = `Account Number,Account Name,Symbol,Description,Quantity,Last Price,Last Price Change,Current Value,Total Gain/Loss Dollar,Percent Of Account,Cost Basis Total,Cost Basis Per Share,Type
Z123,Individual,AAPL,APPLE INC,10.5,$190.50,+$1.20,"$2,000.25","($50.00)",50%,"$1,500.00",$150.00,Cash
Z123,Individual,BRK.B,BERKSHIRE HATHAWAY,2,+$300.00,$0.00,$600.00,$100.00,20%,$500.00,$250.00,Cash
Z123,Individual,SPAXX**,FIDELITY GOVERNMENT MONEY MARKET,6000.00,$1.00,$0.00,$6,000.00,--,20%,--,--,Cash
Z123,Individual,,Account Total,,,,$25050.00,,,$15000.00,,
"The data and information in this spreadsheet is for informational purposes only."`

const schwabPositions = `"Positions for account Individual ...789 as of 09:12 PM ET, 07/07/2026"
""
"Symbol","Description","Qty (Quantity)","Price","Mkt Val (Market Value)","Cost Basis","Gain/Loss $","Security Type"
"MSFT","MICROSOFT CORP","5","$400.00","$2,000.00","$1,750.00","$250.00","Equity"
"SWVXX","SCHWAB VALUE ADVANTAGE MONEY FUND","1000","$1.00","$1,000.00","$1,000.00","$0.00","Cash and Money Market"
"Account Total","--","--","--","$3,200.00","$1,750.00","--","--"`

const robinhoodTrades = `Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
4/1/2024,4/1/2024,4/3/2024,AAPL,Apple Inc,Sell,5,$150.00,$750.00
3/1/2024,3/1/2024,3/5/2024,AAPL,Apple Inc,Buy,10,$100.00,"($1,000.00)"`

const manuallyMapped = `Symbol,Quantity,Price,Value,Average Cost,Name,Currency,Side
AAPL,2.5,$100.00,$250.00,$90.00,Apple Inc,USD,long`

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(10000)
    await page.addInitScript(() => {
      window.flutter_inappwebview = {
        async callHandler(_, request) {
          const { method, data } = JSON.parse(request)
          if (method === 'createStartUpPageContainer' || method === 'rebuildPageContainer') {
            window.g2Title = data.textObject?.[0]?.content ?? ''
            window.g2Texts = (data.textObject ?? []).map(t => t.content).join(' ')
            window.g2Items = data.listObject?.[0]?.itemContainer?.itemName ?? []
          }
          return method === 'createStartUpPageContainer' || method === 'updateImageRawData' ? 0 : true
        }
      }
    })
    await page.route(/^https:/, route => route.abort())
    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForSelector('main:not([inert])')

    async function importCsv(name, text) {
      await page.setInputFiles('#statement', { name, mimeType: 'text/csv', buffer: Buffer.isBuffer(text) ? text : Buffer.from(text) })
    }
    async function waitForSymbol(symbol) {
      await page.waitForFunction(wanted => !document.querySelector('#portfolioNote').textContent.includes('Default portfolio') &&
        Array.from(document.querySelectorAll('#positions .position')).some(row => row.textContent.includes(wanted)), symbol)
    }
    async function clearPortfolio() {
      const rows = await page.locator('#positions .position').count()
      await page.click('#clearStatement')
      assert.equal((await page.textContent('#clearStatement')).trim(), 'Confirm clear')
      assert.equal(await page.locator('#positions .position').count(), rows, 'first clear click must not remove positions')
      await page.click('#clearStatement')
      await page.waitForFunction(() => document.querySelector('#portfolioNote').textContent.includes('Default portfolio'))
      assert.equal((await page.textContent('#clearStatement')).trim(), 'Clear portfolio')
    }

    // The first-run empty state opens directly on Home with broker-neutral copy.
    await page.waitForFunction(() => window.g2Items?.length && window.EvenAppBridge)
    assert.match(await page.evaluate(() => window.g2Texts), /default portfolio/i)
    assert.doesNotMatch(await page.evaluate(() => window.g2Texts), /IBKR/i)
    const help = page.locator('#importHelp')
    const formats = page.locator('#supportedFormats')
    assert.equal(await formats.evaluate(node => node.open), false)
    assert.equal((await formats.locator('summary').innerText()).trim(), 'Supported CSV formats')
    assert.ok(await formats.locator('summary').evaluate(node => node.getBoundingClientRect().height >= 44))
    assert.match(await page.textContent('#portfolioNote'), /^Default portfolio · USD · One share of each · Import your own/)
    const visibleHelp = (await help.innerText()).replace(/\s+/g, ' ')
    assert.match(visibleHelp, /Import an IBKR Activity CSV, Flex XML, or brokerage CSV/i)
    assert.match(visibleHelp, /Positions CSVs are preferred; trade-history imports are estimates/i)
    assert.doesNotMatch(visibleHelp, /Vanguard|Robinhood|TradeStation|Questrade|PDF/i)
    await formats.locator('summary').click()
    assert.equal(await formats.evaluate(node => node.open), true)
    const copy = (await help.innerText()).replace(/\s+/g, ' ')
    assert.match(copy, /Positions \(preferred\): Single-account Fidelity and Schwab CSVs are verified/i)
    assert.match(copy, /Vanguard positions-only and common combined exports are recognized/i)
    assert.match(copy, /E\*TRADE and Merrill positions may match generic layouts/i)
    assert.match(copy, /Other positions CSVs: may be imported or mapped manually \(positions only\)/i)
    assert.match(copy, /Missing cost, currency, or price fields stay unknown/i)
    assert.match(copy, /Trade-history estimates: recognized layouts for Robinhood, Webull, tastytrade, Firstrade, Moomoo, Questrade, Fidelity, and Schwab/i)
    assert.match(copy, /Complete history is required; share counts and average cost are reconstructed/i)
    assert.match(copy, /current prices, cash, totals, and realized P&L are not imported/i)
    assert.match(copy, /PDF and Excel files are not supported/i)
    assert.match(copy, /save Questrade XLSX files as CSV first/i)
    assert.match(copy, /tastytrade, TradeStation, and Moomoo positions are unverified/i)
    assert.match(copy, /files are parsed on this device/i)
    assert.match(copy, /saved only on this phone/i)
    for (const broker of ['Fidelity', 'Schwab', 'Robinhood', 'Webull', 'tastytrade', 'Firstrade', 'Moomoo', 'Questrade', 'TradeStation']) {
      assert.ok(copy.includes(broker), broker + ' missing from import copy')
    }
    await formats.locator('summary').click()
    assert.equal(await formats.evaluate(node => node.open), false)

    // XLS/XLSX/PDF binary files fail explicitly instead of falling into manual CSV mapping.
    await importCsv('positions.xls', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
    await page.waitForFunction(() => /xls/i.test(document.querySelector('#portfolioNote').textContent))
    assert.equal(await page.textContent('#portfolioNote'), 'Excel xls files are not supported. Save or export the data as CSV instead.')
    assert.equal(await page.locator('#mapping').isHidden(), true)
    assert.equal(await page.locator('#positions .position').count(), 10, 'the default portfolio stays')

    await importCsv('positions.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]))
    await page.waitForFunction(() => /xlsx/i.test(document.querySelector('#portfolioNote').textContent))
    assert.match(await page.textContent('#portfolioNote'), /not supported/i)
    assert.equal(await page.locator('#mapping').isHidden(), true)
    assert.equal(await page.locator('#positions .position').count(), 10, 'the default portfolio stays')

    await importCsv('statement.pdf', '%PDF-1.7\n1 0 obj\nendobj\n%%EOF')
    await page.waitForFunction(() => document.querySelector('#portfolioNote').textContent.includes('PDF'))
    assert.match(await page.textContent('#portfolioNote'), /not supported/i)
    assert.equal(await page.locator('#mapping').isHidden(), true)
    assert.equal(await page.locator('#positions .position').count(), 10, 'the default portfolio stays')

    // An old import error is gone after looking at another page.
    await page.click('[value="overview"]')
    await page.click('[value="portfolio"]')
    assert.match(await page.textContent('#portfolioNote'), /^Default portfolio/)

    // Invalid UTF-8 broker files fall back to Windows-1252 instead of mojibake.
    const cp1252Csv = Buffer.concat([
      Buffer.from('Symbol,Description,Quantity,Price,Market Value\nAAPL,Apple ', 'ascii'),
      Buffer.from([0x93]), Buffer.from('A'), Buffer.from([0x94]),
      Buffer.from(' Inc,1,100,100\n', 'ascii')
    ])
    await importCsv('positions-1252.csv', cp1252Csv)
    await page.waitForFunction(() => document.querySelector('#positions').textContent.includes('“A”'))
    assert.equal((await page.textContent('#positions')).includes('�'), false)
    await clearPortfolio()

    // Saving is on by default. Switching it off keeps a successful import in
    // memory without writing positions to device storage.
    assert.equal(await page.locator('#rememberPortfolio').isChecked(), true)
    await page.uncheck('#rememberPortfolio')
    assert.ok(await page.locator('#rememberPortfolioLabel').evaluate(node => node.getBoundingClientRect().height >= 44))
    await importCsv('fidelity.csv', fidelityPositions)
    await waitForSymbol('AAPL')
    assert.match(await page.textContent('#portfolioNote'), /Fidelity positions/)
    assert.doesNotMatch(await page.textContent('#portfolioNote'), /IBKR/)
    assert.match(await page.textContent('#positions'), /BRK B/)
    assert.equal(await page.locator('.position button').first().textContent(), 'Chart')
    assert.equal(await page.locator('.position button').first().isEnabled(), true)
    assert.equal(await page.evaluate(() => localStorage.getItem('sightline.portfolio.v1')), null)

    // Home carries the imported portfolio directly on G2 without a separate stats screen.
    await page.waitForFunction(() => window.g2Items?.includes('Holdings'))

    await page.check('#rememberPortfolio')
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sightline.portfolio.v1')))
    assert.equal(stored.source.label, 'Fidelity positions')
    assert.equal(stored.source.kind, 'positions')
    assert.equal(stored.coverage, undefined)

    // Schwab positions replace the prior portfolio and retain their own honest label.
    await importCsv('schwab.csv', schwabPositions)
    await waitForSymbol('MSFT')
    assert.match(await page.textContent('#portfolioNote'), /Schwab positions/)
    assert.equal(await page.locator('.position button').first().isEnabled(), true)
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sightline.portfolio.v1')))
    assert.equal(stored.source.label, 'Schwab positions')
    assert.equal(stored.holdings.length, 1)

    // Robinhood activity is visibly an estimate and does not invent current values.
    await importCsv('robinhood.csv', robinhoodTrades)
    await waitForSymbol('AAPL')
    assert.match(await page.textContent('#portfolioNote'), /Robinhood trade history estimate/)
    assert.equal(await page.locator('.position button').first().isEnabled(), true)
    assert.equal(await page.textContent('#balances'), '')
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sightline.portfolio.v1')))
    assert.equal(stored.source.estimated, true)
    assert.equal(stored.net, null)
    assert.equal(stored.holdings[0].price, null)
    assert.equal(stored.holdings[0].value, null)
    assert.equal(stored.holdings[0].usListing, true)
    assert.equal(await page.evaluate(() => window.g2Items.includes('Movers')), false)

    // Turning persistence off removes the stored portfolio while the in-memory
    // portfolio remains usable for this session.
    await page.uncheck('#rememberPortfolio')
    assert.equal(await page.evaluate(() => localStorage.getItem('sightline.portfolio.v1')), null)
    assert.match(await page.textContent('#positions'), /AAPL/)

    // An unrecognized flat positions CSV opens memory-only manual mapping with exact-match preselections.
    await clearPortfolio()
    await page.check('#rememberPortfolio')
    await importCsv('mapped.csv', manuallyMapped)
    await page.waitForSelector('#mapping', { state: 'visible' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Map CSV columns')
    assert.match(await page.textContent('#portfolioNote'), /Unrecognized broker CSV/i)
    assert.equal(await page.locator('#map-symbol').inputValue(), 'Symbol')
    assert.equal(await page.locator('#map-quantity').inputValue(), 'Quantity')
    assert.equal(await page.locator('#map-price').inputValue(), 'Price')
    assert.equal(await page.locator('#map-value').inputValue(), 'Value')
    assert.equal(await page.locator('#map-average').inputValue(), 'Average Cost')
    assert.equal(await page.locator('#map-name').inputValue(), 'Name')
    assert.equal(await page.locator('#map-currency').inputValue(), 'Currency')
    assert.equal(await page.locator('#map-symbol').getAttribute('required'), '')
    assert.equal(await page.locator('#map-quantity').getAttribute('required'), '')

    await page.selectOption('#map-quantity', '')
    await page.click('#importMapped')
    assert.match(await page.textContent('#mappingStatus'), /quantity/i)
    await page.selectOption('#map-quantity', 'Quantity')
    await page.click('#importMapped')
    await waitForSymbol('AAPL')
    assert.match(await page.textContent('#portfolioNote'), /Manually mapped positions/)
    assert.equal(await page.locator('#mapping').isHidden(), true)
    assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes('AAPL,2.5'))

    // Quote-contaminated and malformed persisted holdings are dropped without startup failure.
    await page.evaluate(() => {
      const clean = { symbol: 'MSFT', name: 'Microsoft', currency: 'USD', assetClass: 'STK', exchange: 'NASDAQ',
        quantity: 1, price: 100, value: 100, average: 90, unrealized: 10, realized: null }
      const quoted = { ...clean, symbol: 'AAPL', quoteTime: Date.now(), daily: 999 }
      localStorage.setItem('sightline.portfolio.v1', JSON.stringify({
        currency: 'USD', period: '2026-12-11', holdings: [clean, quoted, { ...clean, symbol: 'BAD', quantity: '1' }],
        net: 500, daily: null, unrealized: 10, realized: null, cash: 400,
        buyingPower: null, available: null, excess: null, margin: null,
        constructor: { polluted: true }
      }))
    })
    await page.reload()
    await page.waitForSelector('main:not([inert])')
    await waitForSymbol('MSFT')
    assert.equal(await page.locator('#rememberPortfolio').isChecked(), true)
    assert.doesNotMatch(await page.textContent('#positions'), /AAPL|BAD/)
    assert.match(await page.textContent('#portfolioNote'), /Some saved positions could not be restored/)
    assert.doesNotMatch(await page.textContent('#balances'), /Est\. Net liquidation/i)
    assert.equal(await page.evaluate(() => ({}).polluted), undefined)

    // Portfolio-level coverage marks the whole stored portfolio as quote-tainted.
    await page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('sightline.portfolio.v1'))
      stored.coverage = { count: 1, oldest: 1, complete: true }
      localStorage.setItem('sightline.portfolio.v1', JSON.stringify(stored))
    })
    await page.reload()
    await page.waitForSelector('main:not([inert])')
    await page.waitForFunction(() => document.querySelector('#portfolioNote').textContent.includes('Default portfolio'))
    assert.doesNotMatch(await page.textContent('#balances'), /500/)

    // A malformed container is rejected safely and leaves the broker-neutral empty state.
    await page.evaluate(() => localStorage.setItem('sightline.portfolio.v1',
      '{"period":"2026-12-11","currency":7,"holdings":[],"net":null,"daily":null,"unrealized":null,"realized":null,"cash":null,"buyingPower":null,"available":null,"excess":null,"margin":null}'))
    await page.reload()
    await page.waitForSelector('main:not([inert])')
    await page.waitForFunction(() => window.g2Items?.length && window.EvenAppBridge)
    assert.match(await page.evaluate(() => window.g2Texts), /default portfolio/i)

    // Persistence failure is visible but does not discard the successfully imported in-memory portfolio.
    await page.evaluate(() => {
      const original = Storage.prototype.setItem
      window.originalSetItem = original
      Storage.prototype.setItem = function (key, value) {
        if (key === 'sightline.portfolio.v1') throw new DOMException('Storage is full', 'QuotaExceededError')
        return original.call(this, key, value)
      }
      const host = window.flutter_inappwebview
      const answer = host.callHandler
      host.callHandler = (name, request) => JSON.parse(request).method === 'setLocalStorage' ? false : answer(name, request)
    })
    await page.check('#rememberPortfolio')
    await importCsv('fidelity.csv', fidelityPositions)
    await waitForSymbol('AAPL')
    assert.match(await page.textContent('#portfolioNote'), /not saved/i)
    assert.match(await page.textContent('#positions'), /AAPL/)
    assert.equal(await page.evaluate(() => localStorage.getItem('sightline.portfolio.v1')), null,
      'a failed save must remove any older stored portfolio fail closed')

    assert.deepEqual(errors, [])
    console.log('Broker imports, estimates, manual mapping, malformed storage and broker-neutral copy passed.')
  } finally {
    await browser.close()
  }
}

check().catch(error => { console.error(error); process.exitCode = 1 })
