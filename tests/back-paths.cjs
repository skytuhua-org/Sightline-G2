// Exercise the complete Back sequence through the SDK after actions and lifecycle events.
const assert = require('node:assert/strict')

module.exports = async function checkBackPaths({ page, items, choose, back, send }) {
  const tap = () => send('textEvent', 0)
  const swipe = () => send('textEvent', 2)
  const hold = () => send('listEvent', 9)
  const title = () => page.evaluate(() => window.title)
  const heading = async prefix => {
    try {
      await page.waitForFunction(prefix => window.title?.startsWith(prefix), prefix)
    } catch {
      assert.fail('Expected ' + prefix + ', got ' + await title() + ' with ' + (await items()).join(', '))
    }
  }
  const home = async () => assert.deepEqual(await items(),
    ['Holdings', 'Movers', 'Favorites', 'Overview', 'Quotes & charts', 'Exit…'])
  const foreground = async () => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    if (await page.isVisible('#market')) await page.waitForSelector('#native:not([hidden])', { state: 'attached' })
  }
  const chart = async action => {
    const before = await page.evaluate(() => window.tiles)
    await action()
    await page.waitForFunction(before => window.tiles >= before + 4, before)
    assert.equal(await title(), ' ')
  }
  async function seed(count) {
    await page.evaluate(count => {
      const data = JSON.parse(localStorage.getItem('sightline.portfolio.v1'))
      const names = ['MSFT', 'AMD', ...Array.from({ length: count - 2 }, (_, i) => 'T' + (100 + i))]
      data.holdings = names.map((symbol, i) => ({ ...data.holdings[0], symbol, price: 120 + i }))
      Object.assign(data, { daily: 10, realized: 14, buyingPower: 12, available: 56, excess: 1, margin: 2 })
      localStorage.setItem('sightline.portfolio.v1', JSON.stringify(data))
      localStorage.setItem('sightline.favorites', JSON.stringify(names.map(symbol => ({ symbol, provider: 'stock' }))))
      localStorage.removeItem('lastChart')
    }, count)
    await page.reload()
    await page.waitForFunction(() => window.items?.length)
    await home()
  }

  await seed(2)
  await back()
  await heading('PORTFOLIO 1/2')
  await swipe()
  await heading('PORTFOLIO 2/2')
  await swipe()
  await heading('HOLDINGS')
  await choose('MSFT')
  await heading('MSFT')
  await foreground()
  await swipe()
  await heading('AMD')
  await back()
  await heading('HOLDINGS')
  await foreground()
  await back()
  await heading('PORTFOLIO 2/2')
  await tap()
  await choose('Exit')
  await foreground()
  assert.deepEqual(await items(), ['Cancel', 'Confirm exit'])
  await back()
  await home()
  await back()
  await heading('PORTFOLIO 2/2')
  await back()
  await choose('Cancel')
  await heading('PORTFOLIO 2/2')
  await tap()
  assert.deepEqual(await page.evaluate(() => [window.encodes, window.tiles, window.exits]), [0, 0, []])

  for (const [source, first, second] of [
    ['Favorites', 'MSFT', 'AMD'], ['Holdings', 'MSFT', 'AMD'], ['Movers', 'MSFT', 'AMD'],
    ['Overview', 'SPY', 'QQQ'], ['Quotes & charts', 'AAPL', 'MSFT']
  ]) {
    await choose(source)
    const list = source !== 'Quotes & charts'
    if (list) {
      await heading(source.toUpperCase())
      await choose(first)
    }
    await heading(first)
    await foreground()
    await tap()
    await choose('Interval')
    await foreground()
    await heading('INTERVAL')
    await back()
    await heading('QUOTE')
    await choose('Interval')
    await choose('1 hour')
    await heading(first + '  1H')
    await tap()
    await chart(() => choose('Show chart'))
    await tap()
    await choose('Zoom')
    await foreground()
    await heading('ZOOM')
    await back()
    await heading('CHART')
    await chart(back)
    if (source === 'Holdings') {
      for (const [name, value] of [
        ['Interval', '1 day'], ['Zoom', '12 bars'], ['Indicator', 'SMA 20'],
        ['Indicator', 'RSI 14'], ['Indicator', 'Volume'], ['Indicator', 'Off'],
        ['Show line'], ['Show candles'], ['Hide average cost'], ['Show average cost']
      ]) {
        await tap()
        if (value) await choose(name)
        await chart(() => choose(value ?? name))
      }
    }
    await swipe()
    await page.waitForFunction(ticker => document.querySelector('#fullSymbol').textContent === ticker, second)
    await foreground()
    assert.equal(await title(), ' ')
    await back()
    await heading(second)
    await back()
    if (list) {
      await heading(source.toUpperCase())
      await back()
    }
    await home()
    console.log('Back passed through chart, quote and ' + source)
  }

  await choose('Holdings')
  await choose('AMD')
  await heading('AMD')
  await tap()
  await choose('Interval')
  await hold()
  await home()
  await back()
  await heading('PORTFOLIO 2/2')
  await tap()

  // A failed price fetch and Retry must leave the original parent intact.
  await page.route('**/prices/MSFT/history?*', route => route.fulfill({ status: 503 }), { times: 1 })
  await choose('Favorites')
  await choose('MSFT')
  await page.waitForSelector('#error:not(:empty)', { state: 'attached' })
  await tap()
  await choose('Retry')
  await heading('MSFT')
  await tap()
  await choose('Remove favorite')
  await back()
  assert.deepEqual(await items(), ['AMD'])
  await choose('AMD')
  await heading('AMD')
  await tap()
  await choose('Remove favorite')
  await back()
  assert.ok(!(await items()).includes('Favorites'))
  await back()
  await heading('PORTFOLIO 2/2')

  // Don't let late responses or alert dismissal replace the menu being viewed.
  await seed(2)
  let releaseQuote
  const waitForRelease = new Promise(resolve => { releaseQuote = resolve })
  await page.route('**/prices/MSFT/history?*', async route => {
    await waitForRelease
    await route.fallback()
  }, { times: 1 })
  await choose('Holdings')
  await choose('MSFT')
  await heading('MSFT')
  await back()
  await heading('HOLDINGS')
  releaseQuote()
  await page.waitForLoadState('networkidle')
  await heading('HOLDINGS')
  await choose('MSFT')
  await heading('MSFT')
  await tap()
  await choose('Interval')
  await page.click('#bell')
  await page.fill('#alertPanel input', '100')
  await page.click('#alertPanel button.primary')
  await heading('MSFT reached')
  await back()
  await heading('INTERVAL')
  await back()
  await heading('QUOTE')
  await back()
  await heading('MSFT')
  await back()
  await heading('HOLDINGS')
  await back()
  await home()
  assert.deepEqual(await page.evaluate(() => [window.encodes, window.tiles]), [0, 0])

  await seed(22)
  for (const source of ['Holdings', 'Favorites', 'Movers']) {
    await choose(source)
    await heading(source.toUpperCase())
    if (source === 'Movers') {
      await choose('Check more holdings')
      await heading('MOVERS    /')
      await choose('More…')
      await choose('Check more holdings')
      await heading('MOVERS    /')
    } else await choose('More…')
    const secondPage = await items()
    assert.equal(secondPage.length, 3)
    const ticker = secondPage[1].split(' ')[0]
    await choose(ticker)
    await heading(ticker)
    await foreground()
    await back()
    assert.deepEqual(await items(), secondPage)
    await back()
    assert.equal((await items()).at(-1), 'More…')
    await back()
    await home()
  }
  assert.deepEqual(await page.evaluate(() => [window.encodes, window.tiles]), [0, 0])

  await page.click('[value="image"]')
  await heading('TradingView snapshot')
  await chart(() => page.setInputFiles('#file', 'docs/g2-quote.png'))
  await back()
  await home()
  console.log('Stats, exit, hold, retry, removed favorites, paging and snapshot Back paths passed.')
}
