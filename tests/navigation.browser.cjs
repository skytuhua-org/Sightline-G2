// Drive the built app through the real SDK's event parser, with a local mock of the G2 host.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      // Old saved selections must not turn into stock requests for unrelated tickers.
      if (!sessionStorage.getItem('seeded')) {
        const legacy = { provider: 'kraken', symbol: 'BTC' }
        localStorage.setItem('sightline.favorites', JSON.stringify([legacy]))
        localStorage.setItem('sightline.alerts.v1', JSON.stringify([{
          ...legacy, created: Date.now() - 60000, target: 1, direction: 'above'
        }]))
        localStorage.setItem('lastChart', JSON.stringify({ ...legacy, market: 'BTC', interval: 4 }))
        sessionStorage.setItem('seeded', 'true')
      }
      window.encodes = 0
      window.tiles = 0
      window.exits = []
      window.rebuilds = 0
      const blob = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (...args) {
        window.encodes++
        return blob.apply(this, args)
      }
      window.flutter_inappwebview = {
        async callHandler(_, request) {
          const { method, data } = JSON.parse(request)
          if (method === 'shutDownPageContainer') window.exits.push(data.exitMode)
          if (method === 'textContainerUpgrade' && data.containerID === 1) window.title = data.content
          if (method === 'updateImageRawData') window.tiles++
          if (method === 'createStartUpPageContainer' || method === 'rebuildPageContainer') {
            if (method === 'rebuildPageContainer') window.rebuilds++
            window.items = data.listObject?.[0]?.itemContainer.itemName ?? []
            window.title = data.textObject[0].content
          }
          return method === 'createStartUpPageContainer' || method === 'updateImageRawData' ? 0 : true
        }
      }
    })
    let stream
    await page.routeWebSocket('wss://ws.finnhub.io/**', ws => { stream = ws })
    await page.route(/^https:/, route => {
      const url = new URL(route.request().url())
      if (url.hostname === 'finnhub.io') {
        assert.equal(url.searchParams.get('token'), 'test-only')
        return route.fulfill({ json: { c: 120, pc: 120, t: Math.floor(Date.now() / 1000) } })
      }
      if (url.hostname !== 'fintable.io' || url.pathname.includes('/BTC/')) {
        errors.push('Unexpected request ' + url.hostname + url.pathname)
        return route.abort()
      }
      const bars = Array.from({ length: 300 }, (_, i) => ({
        timestamp: new Date(Date.now() - (299 - i) * 900000).toISOString(),
        open: 140, close: 141, high: 142, low: 139
      }))
      return route.fulfill({ json: { data: { currency: 'USD', bars,
        symbol: url.pathname.split('/')[4], timeframe: url.searchParams.get('timeframe') } } })
    })
    const send = async (type, eventType, index = 0) => {
      await page.evaluate(args => window.EvenAppBridge.handleEvenHubEventChanged(args),
        { type, jsonData: { eventType, currentSelectItemIndex: index } })
    }
    const items = () => page.evaluate(() => window.items)
    async function choose(label) {
      const index = (await items()).findIndex(item => item.startsWith(label))
      assert.notEqual(index, -1, 'Missing ' + label)
      await send('listEvent', 0, index)
    }
    async function back() {
      await page.waitForTimeout(320) // G2 can emit the same double tap through two channels.
      await send((await items()).length ? 'listEvent' : 'textEvent', 3)
    }
    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForFunction(() => window.items?.length)
    assert.deepEqual(await items(), ['Overview', 'Exit…'])
    await back()
    assert.match(await page.evaluate(() => window.title), /No portfolio/)
    await back()
    assert.deepEqual(await items(), ['Cancel', 'Confirm exit'])
    await choose('Cancel')
    assert.match(await page.evaluate(() => window.title), /No portfolio/)
    await send('textEvent', 0)
    await choose('Overview')
    await page.waitForFunction(() => window.items[0]?.startsWith('SPY'))
    await choose('SPY')
    await page.waitForFunction(() => window.title.includes('SPY'))
    await send('textEvent', 0)
    assert.deepEqual(await items(), ['Show chart', 'Time period', 'Bar size', 'Add favorite'])
    await choose('Add favorite')
    await back()
    await page.waitForFunction(() => window.items[0]?.startsWith('SPY'))
    await back()
    assert.deepEqual(await items(), ['Favorites', 'Overview', 'Exit…'])
    await choose('Favorites')
    await choose('SPY')
    await page.waitForFunction(() => window.title.includes('SPY'))
    await back()
    assert.deepEqual(await items(), ['SPY'])
    await back()
    await choose('Overview')
    await page.waitForFunction(() => window.items[0]?.startsWith('SPY'))
    await choose('SPY')
    await page.waitForFunction(() => window.title.includes('SPY'))
    await send('textEvent', 2)
    await page.waitForFunction(() => window.title.includes('QQQ'))
    await send('textEvent', 1)
    await page.waitForFunction(() => window.title.includes('SPY'))
    await send('textEvent', 0)
    await choose('Bar size')
    assert.deepEqual(await items(), [
      '1m · 1 minute', '5m · 5 minutes', '15m · 15 minutes', '1h · 1 hour',
      '1D · 1 day', '1W · 1 week', '1M · 1 month'
    ])
    await back()
    await back()
    assert.deepEqual(await page.evaluate(() => [window.encodes, window.tiles]), [0, 0])
    await send('textEvent', 0)
    await choose('Show chart')
    await page.waitForFunction(() => window.tiles === 4)
    const candleEncodes = await page.evaluate(() => window.encodes)
    assert.equal(candleEncodes, 4)
    await send('textEvent', 0)
    assert.deepEqual(await items(), ['Zoom in', 'Time period', 'Bar size', 'Indicator', 'Show line'])
    await choose('Show line')
    await page.waitForFunction(count => window.tiles > count, 4)
    const lineTiles = await page.evaluate(() => window.tiles)
    const lineEncodes = await page.evaluate(() => window.encodes)
    assert.equal(lineEncodes, candleEncodes + 4)
    await send('textEvent', 0)
    await choose('Show candles')
    await page.waitForFunction(count => window.tiles > count, lineTiles)
    assert.equal(await page.evaluate(() => window.encodes), lineEncodes,
      'returning to byte-identical candles must not re-encode chart PNG tiles')
    await send('textEvent', 0)
    await choose('Zoom in')
    await page.waitForFunction(count => window.tiles > count, lineTiles + 4)
    await send('textEvent', 0)
    assert.ok((await items()).includes('Zoom out'), 'Chart menu must offer Zoom out when zoomed in')
    await choose('Zoom out')
    await back()
    assert.match(await page.evaluate(() => window.title), /SPY/)
    await back()
    assert.match((await items())[0], /^SPY/)
    await back()
    await choose('Favorites')
    await send('listEvent', 9)
    assert.deepEqual(await items(), ['Favorites', 'Overview', 'Exit…'])
    await choose('Exit')
    assert.deepEqual(await items(), ['Cancel', 'Confirm exit'])
    await choose('Cancel')
    await choose('Exit')
    await back()
    assert.deepEqual(await page.evaluate(() => window.exits), [])

    await page.evaluate(() => {
      const holdings = ['MSFT', 'AMD'].map(symbol => ({
        symbol, name: symbol, exchange: 'NASDAQ', assetClass: 'STK', currency: 'USD', price: 120, quantity: 5,
        value: 600, average: 100, unrealized: 100, realized: null
      }))
      localStorage.setItem('sightline.portfolio.v1', JSON.stringify({
        holdings, period: '2026-12-11', currency: 'USD', net: 1500, cash: 300, daily: null,
        unrealized: 200, realized: null, buyingPower: null, available: null, excess: null, margin: null
      }))
      localStorage.setItem('lastChart', JSON.stringify({ provider: 'stock', market: 'NVDA', interval: 5 }))
    })
    await page.reload()
    await page.waitForFunction(() => window.items?.length)
    const home = ['Holdings', 'Movers', 'Favorites', 'Overview', 'Exit…']
    assert.deepEqual(await items(), home)

    // A quote-driven portfolio update refreshes an open Holdings menu in place.
    // Identical visible content causes no rebuild; changed content does not add a Back step.
    await page.click('#prices summary')
    const pricesCopy = (await page.locator('#prices').innerText()).replace(/\s+/g, ' ')
    assert.match(pricesCopy, /stays in memory only/i)
    assert.match(pricesCopy, /stock symbols and the key go to Finnhub/i)
    assert.match(pricesCopy, /Never enter your IBKR token here/i)
    assert.match(pricesCopy, /Quotes older than two minutes are excluded/i)
    assert.match(pricesCopy, /cash and realized P&L stay as imported/i)
    await page.fill('#priceKey', 'test-only')
    await page.click('#connectPrices')
    await page.waitForFunction(() => document.querySelector('#priceStatus').textContent.includes('2/2 recent'))
    await choose('Holdings')
    await page.waitForFunction(() => window.items?.[0]?.includes('Est.'))
    assert.match((await items())[0], /^MSFT\s+Est\. \$600/)
    const rebuildsBefore = await page.evaluate(() => window.rebuilds)
    assert.ok(stream, 'Finnhub WebSocket was not opened')
    stream.send(JSON.stringify({ type: 'trade', data: [{ s: 'MSFT', p: 120, t: Date.now() }] }))
    await page.waitForTimeout(2500)
    assert.equal(await page.evaluate(() => window.rebuilds), rebuildsBefore)
    stream.send(JSON.stringify({ type: 'trade', data: [{ s: 'MSFT', p: 150, t: Date.now() }] }))
    await page.waitForFunction(count => window.rebuilds > count && window.items?.[0]?.includes('$750'), rebuildsBefore)
    assert.match((await items())[0], /^MSFT\s+Est\. \$750/)
    await back()
    assert.deepEqual(await items(), home)
    await page.reload()
    await page.waitForFunction(() => window.items?.length)
    assert.deepEqual(await items(), home)

    await back()
    assert.match(await page.evaluate(() => window.title), /^PORTFOLIO/)
    await send('textEvent', 0)
    assert.deepEqual(await items(), home)
    await choose('Holdings')
    await choose('MSFT')
    await page.waitForFunction(() => window.title.includes('MSFT'))
    await send('textEvent', 0)
    await choose('Add favorite')
    await send('textEvent', 0)
    await choose('Remove favorite')
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('sightline.favorites'))),
      [{ provider: 'stock', symbol: 'SPY' }])
    await send('textEvent', 2)
    await page.waitForFunction(() => window.title.includes('AMD'))
    await back()
    assert.match((await items())[0], /^MSFT/)
    await back()
    assert.deepEqual(await items(), home)
    await choose('Overview')
    await page.waitForFunction(() => window.items[0]?.startsWith('SPY'))
    await choose('SPY')
    await page.waitForFunction(() => window.title.includes('SPY'))
    await send('textEvent', 9)
    await back()
    assert.match(await page.evaluate(() => window.title), /^PORTFOLIO/)
    await back()
    assert.deepEqual(await items(), ['Cancel', 'Confirm exit'])
    await back()
    assert.match(await page.evaluate(() => window.title), /^PORTFOLIO/)
    await send('textEvent', 0)
    await choose('Exit')
    assert.deepEqual(await items(), ['Cancel', 'Confirm exit'])
    assert.deepEqual(await page.evaluate(() => [window.encodes, window.tiles, window.exits]), [0, 0, []])
    await choose('Confirm exit')
    assert.deepEqual(await page.evaluate(() => window.exits), [0])
    await require('./back-paths.cjs')({ page, items, choose, back, send })
    assert.deepEqual(errors, [])
    console.log('G2 list returns, legacy data, stock-only charts, native navigation and confirmed exit passed.')
  } finally { await browser.close() }
}
check().catch(error => { console.error(error); process.exitCode = 1 })
