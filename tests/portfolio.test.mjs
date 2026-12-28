import test from 'node:test'
import assert from 'node:assert/strict'
import { chartSymbol, hasUSChart, parseStatement } from '../src/statement.ts'
import { stockHistory } from '../src/market.ts'
import {
  parseCsvImport,
  portfolioContext,
  portfolioForStorage,
  suggestedMapping,
  validateStoredPortfolio,
  validateStoredPortfolioDetailed
} from '../src/portfolioImport.ts'

const csv = `Statement,Header,Field Name,Field Value
Statement,Data,Period,"December 11, 2026"
Account Information,Data,Account,DU999999
Account Information,Data,Base Currency,USD
Net Asset Value,Header,Asset Class,Prior Total,Current Long,Current Short,Current Total,Change
Net Asset Value,Data,Cash,0,0,0,0,0
Net Asset Value,Data,Total,1250,1200,0,"1,200.00",-50
Realized & Unrealized Performance Summary,Header,Asset Category,Symbol,Realized Total,Unrealized Total,Total
Realized & Unrealized Performance Summary,Data,Total (All Assets),,30,-50,-20
Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Mult,Cost Price,Cost Basis,Close Price,Value,Unrealized P/L,Code
Open Positions,Data,Summary,Stocks,USD,AMD,10,1,125,1250,120,1200,-50,
Open Positions,Total,,Stocks,USD,,,,,1250,,1200,-50,`

test('local IBKR import keeps period, cash, losses and fractional quantities, ignoring totals rows', () => {
  const report = parseStatement(csv.replace(',10,1,', ',10.25,1,'))
  assert.equal(report.period, 'December 11, 2026')
  assert.equal(report.holdings.length, 1)
  assert.equal(report.holdings[0].quantity, 10.25)
  assert.equal(report.holdings[0].unrealized, -50)
  assert.equal(report.net, 1200)
  assert.equal(report.cash, 0)
  assert.equal(report.realized, 30)
  assert.equal(report.unrealized, -50)
  assert.equal(report.daily, null)
  assert.doesNotMatch(JSON.stringify(report), /DU999999/)
  assert.throws(() => parseStatement('symbol,amount\nAMD,200'))
  assert.throws(() => parseStatement(csv + '\nAccount Information,Data,Account,DU333333'))
})

test('a statement uses only identifiable US listings for public charts', () => {
  const header = '\nFinancial Instrument Information,Header,Asset Category,Symbol,Listing Exch'
  const instrument = '\nFinancial Instrument Information,Data,Stocks,AMD,'
  const listed = csv + header + instrument + 'NASDAQ'
  assert.ok(hasUSChart(parseStatement(listed).holdings[0]))
  assert.ok(!hasUSChart(parseStatement(csv + header + instrument + 'LSE').holdings[0]))
  assert.ok(!hasUSChart(parseStatement(listed + instrument + 'LSE').holdings[0]))
  const berkshire = csv.replace('AMD', 'BRK B') + header + '\nFinancial Instrument Information,Data,Stocks,"BRK.B, BRK-B",NYSE'
  const row = parseStatement(berkshire).holdings[0]
  assert.equal(chartSymbol(row.symbol), 'BRK.B')
  assert.ok(hasUSChart(row))
})

test('rejects combined periods, lot-only exports and missing currency', () => {
  assert.throws(() => parseStatement(csv + '\n' + csv), /one statement/)
  assert.throws(() => parseStatement(csv.replace('Summary,Stocks', 'Lot,Stocks')), /summaries/)
  assert.throws(() => parseStatement(csv.replace('USD,AMD', ',AMD')), /format/)
})

test('assigns realized amounts in base currency only for a unique stock match', () => {
  const performance = '\nRealized & Unrealized Performance Summary,Data,Stocks,AMD,40,-50,-10'
  const input = csv.replace('Base Currency,USD', 'Base Currency,EUR')
  const row = parseStatement(input + performance).holdings[0]
  assert.equal(row.realized, 40)
  assert.equal(row.realizedCurrency, 'EUR')
  assert.equal(parseStatement(input + performance + performance).holdings[0].realized, null)
})

test('IBKR statements label their source and repeated identical exchanges do not conflict', () => {
  const report = parseStatement(csv)
  assert.equal(report.source?.broker, 'ibkr')
  assert.equal(report.source?.label, 'IBKR Activity Statement')
  assert.equal(report.source?.kind, 'positions')

  const header = '\nFinancial Instrument Information,Header,Asset Category,Symbol,Listing Exch'
  const instrument = '\nFinancial Instrument Information,Data,Stocks,AMD,'
  const twice = parseStatement(csv + header + instrument + 'NASDAQ' + instrument + 'NASDAQ').holdings[0]
  assert.equal(twice.exchange, 'NASDAQ')
  assert.ok(hasUSChart(twice))
  const conflict = parseStatement(csv + header + instrument + 'NASDAQ' + instrument + 'LSE').holdings[0]
  assert.equal(conflict.exchange, '')
  assert.ok(!hasUSChart(conflict))
})

test('chart eligibility uses usListing only when no explicit exchange is present', () => {
  const base = {
    symbol: 'AAPL', name: 'Apple', currency: 'USD', assetClass: 'STK', quantity: 1,
    price: null, value: null, average: null, unrealized: null, realized: null
  }
  assert.ok(hasUSChart({ ...base, usListing: true }))
  assert.ok(hasUSChart({ ...base, exchange: 'NASDAQ' }))
  assert.ok(!hasUSChart({ ...base, usListing: true, exchange: 'LSE' }))
  assert.ok(!hasUSChart({ ...base, usListing: true, currency: 'CAD' }))
  assert.ok(!hasUSChart({ ...base, usListing: true, assetClass: 'OTHER' }))
  assert.ok(!hasUSChart({ ...base, usListing: true, symbol: 'AAPL 260116C00400000' }))
})

test('IBKR fallback recognition marks curated US listings without fabricating an exchange', () => {
  const row = parseStatement(csv.replaceAll('AMD', 'AAPL')).holdings[0]
  assert.equal(row.exchange, undefined)
  assert.equal(row.usListing, true)
  assert.ok(hasUSChart(row))
})

test('CSV routing uses broker adapters only outside conservative IBKR Activity sections', () => {
  assert.equal(parseCsvImport(csv).source?.broker, 'ibkr')
  const fidelity = `Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value,Cost Basis Per Share
Z123,Individual,AAPL,APPLE INC,2,$100.00,$200.00,$90.00`
  const positions = parseCsvImport(fidelity)
  assert.equal(positions.source?.broker, 'fidelity')
  assert.equal(positions.holdings[0].symbol, 'AAPL')
  const generic = parseCsvImport('Symbol,Quantity\nMSFT,5')
  assert.equal(generic.source?.broker, 'generic')
  assert.equal(generic.holdings[0].quantity, 5)

  const malformedIbkrBeforeGenericRows = `Statement,Data,Period,"December 11, 2026"
Symbol,Quantity
AAPL,10`
  assert.throws(() => parseCsvImport(malformedIbkrBeforeGenericRows), /IBKR Activity Statement|NAV|Open Positions/)
  const truncatedIbkrBeforeGenericRows = `Statement,Header
Symbol,Quantity
AAPL,10`
  assert.throws(() => parseCsvImport(truncatedIbkrBeforeGenericRows), /IBKR Activity Statement|NAV|Open Positions|CSV format/)
})

function validStoredPortfolio() {
  return {
    source: { broker: 'fidelity', label: 'Fidelity positions', kind: 'positions', estimated: false },
    currency: 'USD', period: '2026-12-11',
    holdings: [{
      symbol: 'AAPL', name: 'Apple', currency: 'USD', assetClass: 'STK', exchange: 'NASDAQ',
      quantity: 2, price: 100, value: 200, average: 90, unrealized: 20, realized: null
    }],
    net: 500, daily: null, unrealized: 20, realized: null, cash: 300,
    buyingPower: null, available: null, excess: null, margin: null
  }
}

test('valid legacy persisted portfolios are reconstructed cleanly and invalid holdings are dropped', () => {
  const input = JSON.parse(JSON.stringify(validStoredPortfolio()))
  input.holdings[0].contractId = 123
  input.holdings.push({ ...input.holdings[0], symbol: 'BAD', quantity: '2' })
  input.holdings.push({ ...input.holdings[0], symbol: ' negativeprice', price: -1 })
  input.accounts = []
  Object.defineProperty(input, '__proto__', { value: { polluted: true }, enumerable: true, configurable: true, writable: true })

  const clean = validateStoredPortfolio(input)
  assert.ok(clean)
  assert.equal(clean.holdings.length, 1)
  assert.equal(clean.holdings[0].symbol, 'AAPL')
  assert.equal(clean.holdings[0].quantity, 2)
  assert.equal(clean.holdings[0].quoteTime, undefined)
  assert.equal(clean.holdings[0].daily, undefined)
  assert.equal(clean.holdings[0].contractId, undefined)
  assert.equal(clean.coverage, undefined)
  assert.equal(clean.accounts, undefined)
  assert.equal(clean.source?.label, 'Fidelity positions')
  assert.equal({}.polluted, undefined)
  assert.deepEqual(portfolioContext(clean), 'Fidelity positions · USD · 2026-12-11')
})

test('stored portfolio-level coverage rejects the whole portfolio as quote-tainted', () => {
  for (const coverage of [{ count: 1, oldest: 1, complete: true }, null, undefined]) {
    const input = validStoredPortfolio()
    input.coverage = coverage
    assert.equal(validateStoredPortfolio(input), undefined)
    const detailed = validateStoredPortfolioDetailed(input)
    assert.equal(detailed.portfolio, undefined)
    assert.equal(detailed.droppedHoldings, 0)
  }
})

test('stored holdings with quote-only daily or quoteTime metadata are dropped fail closed', () => {
  for (const key of ['daily', 'quoteTime']) {
    const input = validStoredPortfolio()
    input.holdings[0][key] = key === 'daily' ? null : 123456
    input.holdings.push({
      ...validStoredPortfolio().holdings[0],
      symbol: 'MSFT', name: 'Microsoft', quantity: 1, value: 100
    })
    const detailed = validateStoredPortfolioDetailed(input)
    assert.equal(detailed.droppedHoldings, 1)
    assert.equal(detailed.portfolio?.holdings.length, 1)
    assert.equal(detailed.portfolio?.holdings[0].symbol, 'MSFT')
  }
})

test('persisted validation retains signed short and zero source quantities without inventing corrections', () => {
  const input = validStoredPortfolio()
  input.holdings[0].quantity = -2
  input.holdings[0].value = -200
  const clean = validateStoredPortfolio(input)
  assert.equal(clean?.holdings.length, 1)
  assert.equal(clean?.holdings[0].quantity, -2)
  assert.equal(clean?.holdings[0].value, -200)
  input.holdings[0].quantity = 0
  input.holdings[0].value = 0
  const zero = validateStoredPortfolio(input)
  assert.equal(zero?.holdings.length, 1)
  assert.equal(zero?.holdings[0].quantity, 0)
})

test('persisted malformed containers, accessors, prototypes and source metadata are rejected safely', () => {
  const valid = validStoredPortfolio()
  const containers = [
    null, [], {}, { ...valid, holdings: {} }, { ...valid, currency: 7 }, { ...valid, period: 7 },
    { ...valid, net: '500' }, { ...valid, source: null }, { ...valid, source: { ...valid.source, kind: 'other' } }
  ]
  for (const input of containers) assert.equal(validateStoredPortfolio(input), undefined)

  class Shaped {}
  assert.equal(validateStoredPortfolio(Object.assign(new Shaped(), valid)), undefined)
  const accessor = JSON.parse(JSON.stringify(valid))
  let read = false
  Object.defineProperty(accessor, 'period', { get() { read = true; return '2026-12-11' } })
  assert.equal(validateStoredPortfolio(accessor), undefined)
  assert.equal(read, false)
})

test('storage validation fails closed instead of stripping quote/coverage state', () => {
  const input = validStoredPortfolio()
  input.coverage = { count: 1, oldest: 1, complete: true }
  assert.throws(() => portfolioForStorage(input), /cannot be saved/i)

  const quoted = validStoredPortfolio()
  quoted.holdings[0].quoteTime = 123456
  quoted.holdings[0].daily = 999
  const stored = portfolioForStorage(quoted)
  assert.equal(stored.holdings.length, 0)
  assert.equal(stored.coverage, undefined)
  assert.equal(stored.source?.label, 'Fidelity positions')
  assert.equal(JSON.stringify(stored).includes('quoteTime'), false)
})

test('manual mapping suggestions use only unambiguous exact column matches', () => {
  assert.deepEqual(suggestedMapping(['Symbol', 'Quantity', 'Price', 'Value', 'Average Cost', 'Name', 'Currency', 'Side']), {
    symbol: 'Symbol', quantity: 'Quantity', price: 'Price', value: 'Value',
    average: 'Average Cost', name: 'Name', currency: 'Currency'
  })
  assert.deepEqual(suggestedMapping(['symbol', 'qty', 'symbol']), { quantity: 'qty' })
})

test('minute history rejects when recent per-day requests have no usable session', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
  await assert.rejects(stockHistory('AMD', 1), /Recent minute/)
  assert.equal(request.mock.callCount(), 7)
})

test('stock history uses the most recent 420 valid bars for full-year and intraday periods and rejects a mismatched response', async t => {
  const bars = Array.from({ length: 450 }, (_, index) => ({
    timestamp: new Date(1700000000000 + index * 900000).toISOString(),
    open: '98', high: '100', low: '95', close: '99'
  }))
  const data = { symbol: 'AMD', timeframe: '15min', currency: 'USD', bars }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }))
  const history = await stockHistory('AMD', 15)
  assert.equal(history.bars.length, 420)
  assert.equal(history.bars[0].time, 1700000000 + 30 * 900)
  await assert.rejects(stockHistory('NVDA', 15), /Unexpected/)
  bars[449].low = '101'
  await assert.rejects(stockHistory('AMD', 15), /Invalid/)
})

test('zip signature predicate detects local, empty and spanned archives but not plain PK text', async () => {
  const portfolioImport = await import('../src/portfolioImport.ts')
  assert.equal(typeof portfolioImport.hasZipArchiveSignature, 'function')
  for (const signature of ['PK\u0003\u0004', 'PK\u0005\u0006', 'PK\u0007\u0008']) {
    assert.equal(portfolioImport.hasZipArchiveSignature(signature + 'compressed-data'), true)
  }
  assert.equal(portfolioImport.hasZipArchiveSignature('PK,Quantity\nABC,2'), false)
  assert.equal(portfolioImport.hasZipArchiveSignature('PKEX,Quantity\nABC,2'), false)
})

test('OLE2 byte signatures identify legacy Excel xls files before text decoding', async () => {
  const portfolioImport = await import('../src/portfolioImport.ts')
  assert.equal(typeof portfolioImport.hasOle2CompoundFileSignature, 'function')
  const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00])
  assert.equal(portfolioImport.hasOle2CompoundFileSignature(ole2), true)
  assert.equal(portfolioImport.hasOle2CompoundFileSignature(ole2.buffer), true)
  assert.equal(portfolioImport.hasOle2CompoundFileSignature(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), true)
  assert.equal(portfolioImport.hasOle2CompoundFileSignature(new Uint8Array([0x50, 0x4b, 0x2c, 0x51])), false)
  assert.equal(portfolioImport.hasOle2CompoundFileSignature(new Uint8Array([0xd0, 0xcf, 0x11])), false)
})

test('xls and xlsx signatures are rejected before manual mapping without rejecting plain PK CSV text', async t => {
  const harness = await portfolioHarness(t)
  const xlsMessage = 'Excel xls files are not supported. Save or export the data as CSV instead.'
  const xlsxMessage = 'Excel xlsx files are not supported. Save or export the data as CSV instead.'
  harness.view.start()

  harness.elements.get('csv').value = '\u00d0\u00cf\u0011\u00e0compound-file-data'
  await harness.elements.get('importText').click()
  assert.equal(harness.elements.get('portfolioNote').textContent, xlsMessage)
  assert.equal(harness.elements.get('mapping').hidden, true)

  for (const signature of ['PK\u0003\u0004', 'PK\u0005\u0006', 'PK\u0007\u0008']) {
    harness.elements.get('csv').value = signature + 'compressed-data'
    await harness.elements.get('importText').click()
    assert.equal(harness.elements.get('portfolioNote').textContent, xlsxMessage)
    assert.equal(harness.elements.get('mapping').hidden, true)
  }

  harness.elements.get('csv').value = 'PK,Quantity\nABC,2'
  await harness.elements.get('importText').click()
  assert.notEqual(harness.elements.get('portfolioNote').textContent, xlsxMessage)
  assert.equal(harness.elements.get('mapping').hidden, false)
})

test('stored validation reports dropped holdings separately from the clean portfolio', async () => {
  const portfolioImport = await import('../src/portfolioImport.ts')
  assert.equal(typeof portfolioImport.validateStoredPortfolioDetailed, 'function')
  const input = validStoredPortfolio()
  input.holdings.push({ ...input.holdings[0], symbol: 'BROKEN', quantity: '2' })
  const result = portfolioImport.validateStoredPortfolioDetailed(input)
  assert.equal(result.droppedHoldings, 1)
  assert.equal(result.portfolio?.holdings.length, 1)
  assert.equal(result.portfolio?.holdings[0].symbol, 'AAPL')
})

test('startup surfaces dropped saved positions without exposing their contents', async t => {
  const input = validStoredPortfolio()
  input.holdings.push({ ...input.holdings[0], symbol: 'LEAKY', quantity: '2' })
  const harness = await portfolioHarness(t, { stored: input })
  harness.view.start()
  assert.match(harness.elements.get('portfolioNote').textContent, /Some saved positions could not be restored/)
  assert.doesNotMatch(harness.elements.get('portfolioNote').textContent, /LEAKY|Malformed|quantity/i)
})

test('startup removes a malformed stored portfolio instead of retrying it forever', async t => {
  const malformed = { ...validStoredPortfolio(), holdings: {} }
  const harness = await portfolioHarness(t, { stored: malformed })
  assert.equal(harness.localStorage.getItem(portfolioStorageKey), null)
  assert.equal(harness.view.statement, undefined)
})

test('failed persistence removes any older stored portfolio so it cannot reappear stale', async t => {
  const harness = await portfolioHarness(t, { stored: validStoredPortfolio() })
  harness.view.start()
  harness.localStorage.setItem = () => { throw new Error('quota exceeded') }
  harness.elements.get('csv').value = 'Symbol,Quantity\nMSFT,2'
  await harness.elements.get('importText').click()

  assert.equal(harness.localStorage.getItem(portfolioStorageKey), null)
  assert.match(harness.elements.get('portfolioNote').textContent, /Open in memory, but not saved on this device\./)
  assert.equal(harness.view.statement?.holdings[0]?.symbol, 'MSFT')
})

test('remembering during live quotes persists the unestimated imported statement', async t => {
  const stored = validStoredPortfolio()
  const harness = await portfolioHarness(t, { stored })
  const live = await import('../src/live.ts')
  const quoteTime = Math.floor(Date.now() / 1000)
  t.mock.method(globalThis, 'fetch', async () => Response.json({ c: 110, pc: 105, t: quoteTime }))
  live.setKey('finnhub-session-key')
  t.after(() => live.setKey(''))
  harness.view.start()
  assert.equal(harness.runTimeout(), true)
  await flush()
  await flush()
  assert.equal(harness.runInterval(), true)
  assert.ok(harness.view.current?.coverage, 'test setup should produce an estimated view')
  assert.equal(harness.view.current?.net, 520)
  assert.equal(harness.view.current?.daily, 10)
  assert.equal(harness.view.current?.unrealized, 40)
  assert.equal(harness.view.current?.holdings[0].value, 220)

  const remember = harness.elements.get('rememberPortfolio')
  assert.equal(remember.checked, true, 'saving is on unless the user turned it off')
  remember.checked = false
  remember.fire('change')
  assert.equal(harness.localStorage.getItem(portfolioStorageKey), null)
  remember.checked = true
  remember.fire('change')

  const saved = JSON.parse(harness.localStorage.getItem(portfolioStorageKey))
  assert.equal(saved.net, stored.net)
  assert.equal(saved.daily, stored.daily)
  assert.equal(saved.unrealized, stored.unrealized)
  assert.equal(saved.holdings[0].price, stored.holdings[0].price)
  assert.equal(saved.holdings[0].value, stored.holdings[0].value)
  assert.equal(saved.holdings[0].unrealized, stored.holdings[0].unrealized)
  assert.equal(saved.coverage, undefined)
  assert.equal(JSON.stringify(saved).includes('quoteTime'), false)
})

test('Finnhub connect and stop flows never write the key to local or session storage', async t => {
  const harness = await portfolioHarness(t, { stored: validStoredPortfolio() })
  const live = await import('../src/live.ts')
  t.after(() => live.setKey(''))
  const secret = 'abc123FinnhubUnitSecret'
  const quoteTime = Math.floor(Date.now() / 1000)
  t.mock.method(globalThis, 'fetch', async () => Response.json({ c: 110, pc: 105, t: quoteTime }))
  harness.view.start()
  harness.localStorage.writes.length = 0
  harness.sessionStorage.writes.length = 0

  harness.elements.get('priceKey').value = secret
  harness.elements.get('connectPrices').click()
  assert.equal(live.enabled(), true)
  assert.equal(harness.runTimeout(), true)
  await flush()
  await flush()
  const remember = harness.elements.get('rememberPortfolio')
  remember.checked = false
  remember.fire('change')
  remember.checked = true
  remember.fire('change')
  harness.elements.get('stopPrices').click()
  assert.equal(live.enabled(), false)

  for (const storage of [harness.localStorage, harness.sessionStorage]) {
    assert.equal(storageContains(storage, secret), false,
      secret + ' must not appear in ' + JSON.stringify(storage.writes))
  }
})

test('an exact IBKR Flex token match cannot be submitted as the Finnhub key', async t => {
  const harness = await portfolioHarness(t)
  const live = await import('../src/live.ts')
  t.after(() => live.setKey(''))
  harness.elements.get('flexToken').value = 'abcDEF123456'
  harness.elements.get('priceKey').value = 'abcDEF123456'
  harness.elements.get('connectPrices').click()
  assert.equal(live.enabled(), false)
  assert.equal(harness.elements.get('priceStatus').hidden, false)
  assert.match(harness.elements.get('priceStatusState').textContent, /IBKR Flex token/)
  assert.equal(storageContains(harness.localStorage, 'abcDEF123456'), false)
  assert.equal(storageContains(harness.sessionStorage, 'abcDEF123456'), false)

  harness.elements.get('priceKey').value = 'abcDEF1234560'
  harness.elements.get('connectPrices').click()
  assert.equal(live.enabled(), true, 'only an exact token match is guarded')
})

test('pause aborts an in-flight Flex sync without clearing portfolio state', async t => {
  const harness = await portfolioHarness(t, { stored: validStoredPortfolio() })
  harness.view.start()
  const note = harness.elements.get('portfolioNote').textContent
  const positionsHtml = harness.elements.get('positions').children.length
  assert.ok(positionsHtml > 0, 'test setup should render saved positions')

  let signal
  t.mock.method(globalThis, 'fetch', (url, options = {}) => {
    signal = options.signal
    return new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  })
  harness.elements.get('flexToken').value = 'abcDEF123456'
  harness.elements.get('flexQuery').value = '123456'
  const syncing = harness.elements.get('syncFlex').click()
  await flush()
  assert.equal(harness.elements.get('syncFlex').disabled, true)
  assert.equal(signal?.aborted, false)

  harness.view.pause()
  await syncing
  assert.equal(signal?.aborted, true)
  assert.equal(harness.elements.get('positions').children.length, positionsHtml)
  assert.equal(harness.elements.get('portfolioNote').textContent, note)
  assert.equal(harness.view.statement?.holdings.length, 1)
  assert.equal(harness.elements.get('syncFlex').disabled, false)
})

test('restarting with an unchanged statement does not rebuild portfolio DOM', async t => {
  const harness = await portfolioHarness(t, { stored: validStoredPortfolio() })
  for (const id of ['positions', 'balances']) {
    const element = harness.elements.get(id)
    element.rebuilds = 0
    const original = element.replaceChildren
    element.replaceChildren = function (...nodes) {
      element.rebuilds++
      return original.apply(this, nodes)
    }
  }
  harness.view.start()
  assert.equal(harness.elements.get('positions').rebuilds, 1)
  assert.equal(harness.elements.get('balances').rebuilds, 1)
  harness.view.start()
  assert.equal(harness.elements.get('positions').rebuilds, 1)
  assert.equal(harness.elements.get('balances').rebuilds, 1)
})

const portfolioStorageKey = 'sightline.portfolio.v1'

function storageContains(storage, secret) {
  const exposes = (key, value) => String(key).includes(secret) || String(value).includes(secret)
  return [...storage.entries.entries()].some(([key, value]) => exposes(key, value)) ||
    storage.writes.some(write => exposes(write.key, write.value))
}

function flush() {
  return new Promise(resolve => setImmediate(resolve))
}

async function portfolioHarness(t, { stored } = {}) {
  const environment = installPortfolioEnvironment(t)
  if (stored !== undefined) {
    environment.localStorage.entries.set(portfolioStorageKey, JSON.stringify(stored))
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }))
  const live = await import('../src/live.ts')
  live.setKey('')
  const { portfolio } = await import('../src/portfolio.ts')
  const renders = []
  let replacements = 0
  const view = portfolio(
    (frame, status, stats) => renders.push({ frame, status, stats }),
    () => {},
    () => { replacements++ }
  )
  return {
    ...environment,
    view,
    renders,
    replacements: () => replacements
  }
}

function memoryStorage() {
  const entries = new Map()
  const writes = []
  return {
    entries,
    writes,
    get length() { return entries.size },
    key(index) { return [...entries.keys()][index] ?? null },
    getItem(key) { return entries.has(String(key)) ? entries.get(String(key)) : null },
    setItem(key, value) {
      const text = String(value)
      entries.set(String(key), text)
      writes.push({ key: String(key), value: text })
    },
    removeItem(key) {
      entries.delete(String(key))
      writes.push({ key: String(key), value: null })
    },
    clear() {
      entries.clear()
      writes.push({ key: '', value: null })
    }
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.attributes = {}
    this.listeners = {}
    this.hidden = false
    this.disabled = false
    this.checked = false
    this.value = ''
    this.textContent = ''
    this.open = false
    this.id = ''
    this.className = ''
    this.name = ''
    this.required = false
  }

  append(...nodes) {
    for (const node of nodes) {
      this.children.push(node)
      if (node && typeof node === 'object') node.parentNode = this
    }
  }

  replaceChildren(...nodes) {
    this.children.length = 0
    this.append(...nodes)
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value)
  }

  getAttribute(name) {
    return this.attributes[name] ?? null
  }

  addEventListener(type, listener) {
    if (!this.listeners[type]) this.listeners[type] = []
    this.listeners[type].push(listener)
  }

  fire(type) {
    for (const listener of this.listeners[type] ?? []) listener.call(this, { target: this })
  }

  click() {
    return this.onclick?.()
  }

  focus() {
    this.focused = true
  }

  add(option) {
    this.append(option)
  }

  replaceWith(node) {
    const siblings = this.parentNode.children
    siblings[siblings.indexOf(this)] = node
    node.parentNode = this.parentNode
  }

  querySelectorAll(selector) {
    const tags = selector.toUpperCase().split(', ')
    return descendants(this).filter(node => tags.includes(node.tagName))
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

class FakeOption extends FakeElement {
  constructor(text = '', value) {
    super('option')
    this.text = text
    this.textContent = text
    this.value = value ?? text
  }
}

function descendants(element) {
  return element.children.flatMap(child => [child, ...descendants(child)])
}

function createFakeDocument() {
  const tags = {
    statement: 'input', csv: 'textarea', paste: 'details', mapping: 'details',
    portfolioNote: 'p', filter: 'input', positions: 'div', rememberPortfolio: 'input',
    flex: 'details', flexToken: 'input', flexQuery: 'input', syncFlex: 'button', flexStatus: 'p',
    priceKey: 'input', priceStatus: 'p', priceStatusState: 'span', priceStatusDetail: 'span', connectPrices: 'button', stopPrices: 'button',
    importHelp: 'p', balances: 'div', positionsTitle: 'h2', clearStatement: 'button',
    showMovers: 'button', importStatement: 'button', importText: 'button', importMapped: 'button',
    mappingFields: 'div', mappingStatus: 'p', prices: 'details'
  }
  const elements = new Map()
  const document = {
    addEventListener() {},
    body: new FakeElement('body'),
    createElement(tagName) {
      const element = new FakeElement(tagName)
      if (tagName === 'canvas') {
        let context
        element.width = 0
        element.height = 0
        element.getContext = () => {
          if (!context) {
            context = {
              canvas: element,
              fillRect() {}, fillText() {}, drawImage() {},
              getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
              putImageData() {}
            }
          }
          return context
        }
      }
      return element
    },
    getElementById(id) {
      if (!elements.has(id)) {
        const element = new FakeElement('div')
        element.id = id
        elements.set(id, element)
      }
      return elements.get(id)
    }
  }
  for (const [id, tagName] of Object.entries(tags)) {
    const element = new FakeElement(tagName)
    element.id = id
    elements.set(id, element)
  }
  for (const id of ['statement', 'stopPrices', 'priceStatus', 'showMovers', 'positionsTitle', 'filter', 'mapping', 'clearStatement']) {
    elements.get(id).hidden = true
  }
  for (const id of ['paste', 'mapping', 'flex', 'prices']) {
    elements.get(id).append(new FakeElement('summary'))
  }
  return { document, elements }
}

function installPortfolioEnvironment(t) {
  const names = ['window', 'document', 'localStorage', 'sessionStorage', 'WebSocket', 'Option', 'clearTimeout', 'clearInterval']
  const original = Object.fromEntries(names.map(name => [name, globalThis[name]]))
  const { document, elements } = createFakeDocument()
  const localStorage = memoryStorage()
  const sessionStorage = memoryStorage()
  let nextId = 0
  const timeouts = new Map()
  const intervals = new Map()
  const listeners = {}
  const setTimeoutFake = (callback, ms = 0) => {
    const id = ++nextId
    timeouts.set(id, { callback, ms })
    return id
  }
  const setIntervalFake = (callback, ms = 0) => {
    const id = ++nextId
    intervals.set(id, { callback, ms })
    return id
  }
  const clearTimeoutFake = id => {
    if (!timeouts.delete(id) && original.clearTimeout) original.clearTimeout(id)
  }
  const clearIntervalFake = id => {
    if (!intervals.delete(id) && original.clearInterval) original.clearInterval(id)
  }
  class Socket {
    constructor(url) {
      this.url = url
      this.readyState = 0
    }
    send() {}
    close() { this.readyState = 3 }
  }
  const window = {
    setTimeout: setTimeoutFake,
    setInterval: setIntervalFake,
    clearTimeout: clearTimeoutFake,
    clearInterval: clearIntervalFake,
    addEventListener(type, listener) {
      if (!listeners[type]) listeners[type] = []
      listeners[type].push(listener)
    },
    scrollTo() {}
  }
  globalThis.window = window
  globalThis.document = document
  globalThis.localStorage = localStorage
  globalThis.sessionStorage = sessionStorage
  globalThis.WebSocket = Socket
  globalThis.Option = FakeOption
  globalThis.clearTimeout = clearTimeoutFake
  globalThis.clearInterval = clearIntervalFake
  t.after(() => {
    for (const name of names) {
      if (original[name] === undefined) delete globalThis[name]
      else globalThis[name] = original[name]
    }
  })
  return {
    document,
    elements,
    localStorage,
    sessionStorage,
    window,
    timeouts,
    intervals,
    windowListeners: listeners,
    runTimeout() {
      const next = timeouts.entries().next().value
      if (!next) return false
      timeouts.delete(next[0])
      next[1].callback()
      return true
    },
    runInterval() {
      const next = intervals.entries().next().value
      if (!next) return false
      next[1].callback()
      return true
    }
  }
}
