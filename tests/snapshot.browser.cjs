// Snapshot album bridge hardening against the standalone build.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { chromium } = require('playwright')

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      window.calls = []
      window.flutter_inappwebview = {
        async callHandler(_, request) {
          const { method, data } = JSON.parse(request)
          window.calls.push(method)
          if (method === 'pickImageFromAlbum') return window.nextAlbumAsset ?? null
          if (method === 'createStartUpPageContainer' || method === 'rebuildPageContainer') {
            window.g2Title = data.textObject?.[0]?.content ?? ''
            window.g2Items = data.listObject?.[0]?.itemContainer?.itemName ?? []
          }
          return method === 'createStartUpPageContainer' || method === 'updateImageRawData' ? 0 : true
        }
      }
    })
    await page.route(/^https:/, route => route.abort())
    await page.goto(process.env.SIGHTLINE_TEST_URL || 'http://127.0.0.1:5201')
    await page.waitForSelector('main:not([inert])')
    await page.waitForFunction(() => window.EvenAppBridge)
    await page.click('[value="image"]')

    await page.evaluate(() => {
      window.nextAlbumAsset = { path: '/tmp/evil.svg', name: 'evil.svg', mimeType: 'image/svg+xml', size: 110, base64: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCI+PHJlY3Qgd2lkdGg9IjEwIiBoZWlnaHQ9IjEwIiBmaWxsPSJyZWQiLz48L3N2Zz4=' }
    })
    await page.click('#pick')
    await page.waitForFunction(() => /PNG, JPEG, or WebP/.test(document.querySelector('#error').textContent))
    assert.equal(await page.evaluate(() => window.calls.filter(method => method === 'updateImageRawData').length), 0)

    // A 4097×1 image is trivially small compressed but exceeds the conservative
    // 4096-pixel dimension guard, so it must never reach the glasses bitmap path.
    const widePng = await page.evaluate(() => {
      const source = document.createElement('canvas')
      source.width = 4097
      source.height = 1
      const context = source.getContext('2d')
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, source.width, source.height)
      return source.toDataURL('image/png').split(',')[1]
    })
    await page.evaluate(asset => {
      window.nextAlbumAsset = asset
      document.querySelector('#error').textContent = ''
    }, { path: '/tmp/wide.png', name: 'wide.png', mimeType: 'image/png', size: widePng.length, base64: widePng })
    await page.click('#pick')
    await page.waitForFunction(() => /Could not read this snapshot/.test(document.querySelector('#error').textContent))
    assert.equal(await page.evaluate(() => window.calls.filter(method => method === 'updateImageRawData').length), 0)

    await page.evaluate(() => {
      window.nextAlbumAsset = { path: '/tmp/huge.png', name: 'huge.png', mimeType: 'image/png', size: 12000000, base64: 'A'.repeat(11184812) }
      document.querySelector('#error').textContent = ''
    })
    await page.click('#pick')
    await page.waitForFunction(() => document.querySelector('#error').textContent === 'Snapshot image is too large.')

    const png = readFileSync('docs/g2-quote.png').toString('base64')
    await page.evaluate(asset => { window.nextAlbumAsset = asset }, { path: '/tmp/chart.png', name: 'chart.png', mimeType: 'image/png', size: png.length, base64: png })
    await page.click('#pick')
    await page.waitForFunction(() => window.calls.some(method => method === 'updateImageRawData'))
    assert.equal(await page.locator('#error').textContent(), '')
    assert.deepEqual(errors, [])
    console.log('Snapshot album MIME/base64 checks passed.')
  } finally {
    await browser.close()
  }
}

check().catch(error => { console.error(error); process.exitCode = 1 })
