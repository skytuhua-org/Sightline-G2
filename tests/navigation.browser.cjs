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
      window.encodes = 0
      window.tiles = 0
      window.exits = []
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
            window.items = data.listObject?.[0]?.itemContainer.itemName ?? []
            window.title = data.textObject[0].content
          }
          return method === 'createStartUpPageContainer' || method === 'updateImageRawData' ? 0 : true
        }
      }
    })
    await page.route(/^https:/, route => {
      const url = new URL(route.request().url())
      if (url.hostname !== 'fintable.io') return route.abort()
      const bars = Array.from({ length: 48 }, (_, i) => ({
        timestamp: new Date(Date.now() - (47 - i) * 900000).toISOString(),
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
    await page.goto('http://127.0.0.1:5201')
    await page.waitForFunction(() => window.items?.length)
    assert.deepEqual(await items(), ['Overview', 'Quotes & charts'])
    await choose('Quotes')
    await page.waitForFunction(() => window.title.includes('AAPL'))
    await send('textEvent', 0)
    assert.deepEqual(await items(), ['Show chart', 'Interval', 'Add favorite', 'Switch to crypto'])
    await choose('Add favorite')
    await back()
    await choose('Favorites')
    await choose('AAPL')
    await page.waitForFunction(() => window.title.includes('AAPL'))
    await back()
    assert.deepEqual(await items(), ['AAPL'])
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
    await choose('Interval')
    await back()
    await back()
    assert.deepEqual(await page.evaluate(() => [window.encodes, window.tiles]), [0, 0])
    await send('textEvent', 0)
    await choose('Show chart')
    await page.waitForFunction(() => window.tiles === 4)
    await send('textEvent', 0)
    assert.deepEqual(await items(), ['Interval', 'Zoom', 'Indicator', 'Show line'])
    await choose('Zoom')
    await choose('12 bars')
    await page.waitForFunction(() => window.tiles > 4)
    await back()
    assert.match(await page.evaluate(() => window.title), /SPY/)
    await back()
    assert.match((await items())[0], /^SPY/)
    await back()
    await choose('Favorites')
    await send('listEvent', 9)
    assert.deepEqual(await items(), ['Favorites', 'Overview', 'Quotes & charts'])
    assert.deepEqual(await page.evaluate(() => window.exits), [])
    await back()
    assert.deepEqual(await page.evaluate(() => window.exits), [0])
    assert.deepEqual(errors, [])
    console.log('G2 navigation, native quotes, chart tiles, list returns and direct exit passed.')
  } finally { await browser.close() }
}
check().catch(error => { console.error(error); process.exitCode = 1 })
