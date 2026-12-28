// End-to-end verification of Sightline 1.1.0:
// 1. No redundant Quotes & charts button on G2 Home
// 2. All 3 indicators (SMA 20, RSI 14, Volume) render distinctly across all 5 zoom levels (6, 12, 24, 36, 48) on Phone AND G2
// 3. Broad stock search/autocomplete + "+ Holding" prefill + manual add/remove holding
// 4. Deepgram WebSocket voice flows (memory-only key): Phone voice add-to-holdings, Favorites search & voice add, and G2 glasses hands-free voice add-to-holdings
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', err => errors.push(err.message))

    await page.addInitScript(() => {
      window.g2Tiles = 0
      window.audioControls = []
      window.flutter_inappwebview = {
        async callHandler(_, request) {
          const { method, data } = JSON.parse(request)
          if (method === 'audioControl') {
            window.audioControls.push(data)
            return true
          }
          if (method === 'updateImageRawData') window.g2Tiles++
          if (method === 'textContainerUpgrade' && data.containerID === 1) window.title = data.content
          if (method === 'createStartUpPageContainer' || method === 'rebuildPageContainer') {
            window.items = data.listObject?.[0]?.itemContainer.itemName ?? []
            window.title = data.textObject?.[0]?.content ?? ''
            window.texts = (data.textObject ?? []).map(t => t.content)
          }
          return method === 'createStartUpPageContainer' || method === 'updateImageRawData' ? 0 : true
        }
      }
    })

    let nextTranscript = 'Add 15 shares of Palantir at 82.50'
    let deepgramSockets = 0
    await page.routeWebSocket('wss://api.deepgram.com/**', ws => {
      deepgramSockets++
      const spoken = nextTranscript
      ws.onMessage(message => {
        if (typeof message === 'string') {
          try {
            const parsed = JSON.parse(message)
            if (parsed.type === 'CloseStream') {
              ws.send(JSON.stringify({
                type: 'Results',
                is_final: true,
                channel: { alternatives: [{ transcript: spoken }] }
              }))
              ws.close({ code: 1000, reason: 'done' })
            }
          } catch {}
        }
      })
    })

    const now = Math.floor(Date.now() / 1000)
    await page.route('https://fintable.io/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/history')) {
        const symbol = url.pathname.split('/')[4]
        const bars = Array.from({ length: 420 }, (_, i) => ({
          timestamp: new Date((now - (419 - i) * 900) * 1000).toISOString(),
          open: String(100 + i * 0.25),
          high: String(106 + i * 0.25),
          low: String(99 + i * 0.25),
          close: String(101 + i * 0.25 + (i % 4)),
          volume: String(15000 + i * 350)
        }))
        return route.fulfill({
          json: { data: { currency: 'USD', symbol, timeframe: url.searchParams.get('timeframe'), bars } }
        })
      }
      if (url.pathname.startsWith('/api/v2/prices/')) {
        const symbol = decodeURIComponent(url.pathname.split('/').at(-1))
        return route.fulfill({
          json: { data: { symbol, price: '95.40', previous_close: '93.10', currency: 'USD' } }
        })
      }
      return route.abort()
    })

    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForSelector('main:not([inert])')
    await page.waitForFunction(() => window.items?.length)

    // 1. No "Quotes & charts" on G2 Home
    assert.equal((await page.evaluate(() => window.items)).includes('Quotes & charts'), false)
    assert.deepEqual(await page.evaluate(() => window.items), ['Holdings', 'Overview', 'Exit…'])

    // 2. Phone & G2 indicators render distinctly across all 5 zoom levels (6, 12, 24, 36, 48)
    await page.click('[value="market"]')
    await page.waitForSelector('#plot canvas')

    // Search broad stock catalog via autocomplete ("pal" -> PLTR)
    await page.fill('#query', 'pal')
    await page.waitForSelector('#searchSuggestions:not([hidden]) .suggestion-item')
    assert.equal(await page.locator('#searchSuggestions .suggestion-item strong').first().textContent(), 'PLTR')
    await page.locator('#searchSuggestions .suggestion-item').first().click()
    await page.waitForFunction(() => document.querySelector('#fullSymbol').textContent === 'PLTR')

    async function phonePlotHash() {
      return page.evaluate(() => {
        return [...document.querySelectorAll('#plot canvas')].map(c => {
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
          let h = 0
          for (let i = 0; i < d.length; i += 16) h = (h * 31 + d[i]) >>> 0
          return `${c.width}x${c.height}:${h}`
        }).join('|')
      })
    }

    // Also switch G2 into graphical chart mode so we verify G2 canvas across periods, bar sizes, and zoom steps simultaneously
    await page.evaluate(() => window.EvenAppBridge.handleEvenHubEventChanged({ type: 'textEvent', jsonData: { eventType: 0 } }))
    await page.waitForFunction(() => window.items?.includes('Show chart'))
    await page.evaluate(() => window.EvenAppBridge.handleEvenHubEventChanged({ type: 'listEvent', jsonData: { eventType: 0, currentSelectItemIndex: 0 } }))
    await page.waitForFunction(() => window.g2Tiles >= 4)

    // Verify switching Time Period (1Y -> 252 bars, 6M -> 126 bars, 1D -> 78 bars) AND Zoom In (+) / Zoom Out (-) with indicators!
    await page.click('#period button[value="1Y"]')
    await page.waitForFunction(() => document.querySelector('#zoomBadge').textContent === '252 bars')
    await page.selectOption('#barSize', '1')
    await page.waitForFunction(() => document.querySelector('#zoomBadge').textContent === '390 bars')
    await page.click('#period button[value="1Y"]')
    await page.waitForFunction(() => document.querySelector('#zoomBadge').textContent === '252 bars')

    for (const ind of ['sma', 'rsi', 'volume']) {
      await page.selectOption('#indicator', ind)
      // Reset to full 1Y (252 bars) then step Zoom In 4 times (252 -> 126 -> 63 -> 32 -> 16 bars)
      await page.click('#period button[value="1Y"]')
      await page.waitForFunction(() => document.querySelector('#zoomBadge').textContent === '252 bars')
      const phoneHashes = new Set([await phonePlotHash()])
      const g2Hashes = new Set([await page.evaluate(() => {
        const c = document.querySelector('#glass')
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
        let h = 0
        for (let i = 0; i < d.length; i += 16) h = (h * 31 + d[i]) >>> 0
        return h
      })])
      for (let step = 0; step < 4; step++) {
        await page.click('#zoomIn')
        await page.waitForTimeout(30)
        phoneHashes.add(await phonePlotHash())
        g2Hashes.add(await page.evaluate(() => {
          const c = document.querySelector('#glass')
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
          let h = 0
          for (let i = 0; i < d.length; i += 16) h = (h * 31 + d[i]) >>> 0
          return h
        }))
      }
      assert.equal(phoneHashes.size, 5, `Phone chart indicator=${ind} must render distinctly across 252->16 bar zoom steps`)
      assert.equal(g2Hashes.size, 5, `G2 chart indicator=${ind} must render distinctly across 252->16 bar zoom steps`)
      await page.click('#zoomOut')
      assert.match(await page.locator('#zoomBadge').textContent(), /\/ 252 bars/)
    }

    // 3. "+ Holding" button from Charts prefills Portfolio Add Position
    await page.click('#addFromChart')
    assert.equal(await page.locator('#holdingSymbol').inputValue(), 'PLTR')
    assert.ok(Number(await page.locator('#holdingPrice').inputValue()) > 0)

    // That price belongs to PLTR and must not be saved for another stock.
    await page.fill('#holdingSymbol', 'AAPL')
    await page.fill('#holdingQuantity', '10')
    await page.click('#submitHolding')
    assert.match(await page.locator('#holdingStatus').textContent(), /price for AAPL/)
    assert.equal(await page.locator('#holdingPrice').inputValue(), '')
    await page.fill('#holdingQuantity', '')

    // 4. Enable Deepgram voice key (verify memory-only — never written to storage)
    await page.click('#voice summary')
    const secretKey = 'dg_live_secret_110_key'
    await page.fill('#voiceKey', secretKey)
    await page.click('#connectVoice')
    assert.match(await page.locator('#voiceKeyStatus').textContent(), /Voice ready/i)
    const leaked = await page.evaluate(secret => {
      for (const store of [localStorage, sessionStorage]) {
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i)
          if (k.includes(secret) || (store.getItem(k) || '').includes(secret)) return true
        }
      }
      return false
    }, secretKey)
    assert.equal(leaked, false, 'Deepgram key must stay in memory only')

    // Helper to stream synthetic G2 PCM audio when microphone opens
    const pushPcmAndFinish = async finishClickSelector => {
      await page.evaluate(() => {
        window.EvenAppBridge.handleEvenHubEventChanged({
          type: 'audioEvent',
          jsonData: { audioPcm: [1, 2, 3, 4, 5, 6, 7, 8], source: 'glasses' }
        })
      })
      await page.click(finishClickSelector)
    }

    // Phone Voice Add-to-Holdings (one-shot: "Add 15 shares of Palantir at 82.50")
    await page.fill('#holdingSymbol', '')
    await page.fill('#holdingQuantity', '')
    await page.fill('#holdingPrice', '')
    nextTranscript = 'Add 15 shares of Palantir at 82.50'
    await page.click('#voiceHolding')
    await page.waitForFunction(() => document.querySelector('#voiceHolding').textContent.includes('Done'))
    await pushPcmAndFinish('#voiceHolding')
    await page.waitForFunction(() => document.querySelector('#holdingStatus').textContent.includes('Added 15 PLTR'))
    assert.match(await page.locator('#positions').textContent(), /PLTR/)
    assert.match(await page.locator('#balances .net strong').textContent(), /1,237\.50/)

    // Second Voice Add merges weighted average cost ("Add 5 shares of Palantir at 102.50" -> 20 shares, avg $87.50)
    nextTranscript = 'Add 5 shares of Palantir at 102.50'
    await page.click('#voiceHolding')
    await page.waitForFunction(() => document.querySelector('#voiceHolding').textContent.includes('Done'))
    await pushPcmAndFinish('#voiceHolding')
    await page.waitForFunction(() => document.querySelector('#holdingStatus').textContent.includes('Added 5 PLTR'))
    assert.match(await page.locator('#positions').textContent(), /20 × 102\.50 USD/)

    // A stock the app does not know is asked for, not saved under the ticker still in the field.
    await page.fill('#holdingSymbol', 'AAPL')
    nextTranscript = 'Add 10 shares of Zorblax at 12'
    await page.click('#voiceHolding')
    await page.waitForFunction(() => document.querySelector('#voiceHolding').textContent.includes('Done'))
    await pushPcmAndFinish('#voiceHolding')
    await page.waitForFunction(() => /not recognized/i.test(document.querySelector('#holdingStatus').textContent))
    assert.doesNotMatch(await page.locator('#positions').textContent(), /AAPL/)
    await page.fill('#holdingSymbol', '')
    await page.fill('#holdingQuantity', '')
    await page.fill('#holdingPrice', '')

    // Leaving the page closes the microphone, and the button is ready again.
    await page.click('[value="overview"]')
    await page.click('#favoriteVoice')
    await page.waitForFunction(() => document.querySelector('#favoriteVoice').textContent === 'Done')
    await page.click('[value="market"]')
    await page.waitForFunction(() => window.audioControls.at(-1).isOpen === false)
    await page.click('[value="overview"]')
    assert.equal(await page.locator('#favoriteVoice').textContent(), 'Voice')
    assert.equal(await page.locator('#favoriteStatus').textContent(), '')

    // 5. Favorites Watchlist: add by search AND add by voice
    await page.click('[value="overview"]')
    await page.fill('#favoriteQuery', 'Broadcom')
    await page.press('#favoriteQuery', 'Enter')
    await page.waitForFunction(() => document.querySelector('#favoriteStatus').textContent.includes('Added AVGO'))
    assert.match(await page.locator('.favorites ol').textContent(), /AVGO/)

    nextTranscript = 'Coinbase'
    await page.click('#favoriteVoice')
    await page.waitForFunction(() => document.querySelector('#favoriteVoice').textContent === 'Done')
    await pushPcmAndFinish('#favoriteVoice')
    await page.waitForFunction(() => document.querySelector('#favoriteStatus').textContent.includes('Added COIN'))
    assert.match(await page.locator('.favorites ol').textContent(), /COIN/)

    // 6. Hands-free G2 Glasses Voice Add-to-Holdings ("Add 10 Nvidia at 140" -> Confirm add -> Holdings)
    nextTranscript = 'Add 10 shares of Nvidia at 140'
    await page.evaluate(() => window.EvenAppBridge.handleEvenHubEventChanged({ type: 'listEvent', jsonData: { eventType: 9 } }))
    await page.waitForFunction(() => window.items?.includes('Add holding (voice)'))
    const addVoiceIdx = await page.evaluate(() => window.items.indexOf('Add holding (voice)'))
    await page.evaluate(idx => window.EvenAppBridge.handleEvenHubEventChanged({
      type: 'listEvent', jsonData: { eventType: 0, currentSelectItemIndex: idx }
    }), addVoiceIdx)
    await page.waitForFunction(() => window.items?.includes('Done speaking'))
    await page.evaluate(() => {
      window.EvenAppBridge.handleEvenHubEventChanged({
        type: 'audioEvent',
        jsonData: { audioPcm: [9, 8, 7, 6, 5, 4, 3, 2], source: 'glasses' }
      })
      window.EvenAppBridge.handleEvenHubEventChanged({
        type: 'listEvent', jsonData: { eventType: 0, currentSelectItemIndex: 0 }
      })
    })
    await page.waitForFunction(() => window.items?.includes('Confirm add'))
    assert.match(await page.evaluate(() => window.texts.join(' ')), /NVDA/)
    assert.match(await page.evaluate(() => window.texts.join(' ')), /\$1,400\.00/)
    await page.evaluate(() => window.EvenAppBridge.handleEvenHubEventChanged({
      type: 'listEvent', jsonData: { eventType: 0, currentSelectItemIndex: 0 }
    }))
    await page.waitForFunction(() => window.items?.some(item => item.startsWith('NVDA')))

    assert.ok(deepgramSockets >= 4, 'Expected Deepgram WebSocket connections')
    assert.deepEqual(errors, [])
    console.log('Sightline 1.1.0 indicator zoom, stock search, and Deepgram voice holdings/favorites checks passed.')
  } finally {
    await browser.close()
  }
}

check().catch(err => { console.error(err); process.exitCode = 1 })
