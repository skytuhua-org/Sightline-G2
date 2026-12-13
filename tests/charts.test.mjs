import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { candles, marketUrl } from '../src/market.ts'

test('Kraken pair mapping, ordering and stale data detection', () => {
  assert.match(marketUrl('BTC', 15), /pair=XBTUSD&interval=15$/)
  const now = Math.floor(Date.now() / 1000)
  const row = time => [time, '99', '105', '93', '100']
  const parse = (...rows) => candles({ error: [], result: { XXBTZUSD: rows, last: now } }, 1)
  assert.equal(parse(row(now - 60), row(now))[1].close, 100)
  assert.throws(() => parse(row(now), row(now - 60)), /Invalid candle/)
  assert.throws(() => parse(row(now - 500), row(now - 440)), /Stale candles/)
  assert.throws(() => parse(row(now - 60), [now, 1, 2, 0, 100]), /Invalid candle/)
})

test('only desktop publishes, QR receiver reads current frame until stopped', async t => {
  const port = 18787
  const origin = 'http://127.0.0.1:' + port
  const server = spawn(process.execPath, ['start.mjs'], {
    env: { ...process.env, SIGHTLINE_PORT: String(port) }
  })
  t.after(() => server.kill())
  await once(server.stdout, 'data')
  const [receiver] = await (await fetch(origin + '/pair')).json()
  if (!receiver) return t.skip('Requires a local network interface')
  const frame = receiver + 'frame'
  assert.match(await (await fetch(receiver)).text(), /data-role="receiver"/)
  assert.equal((await fetch(new URL('/pair', receiver))).status, 404)
  const chart = { headers: { 'X-Sightline': 'chart' } }
  assert.equal((await fetch(receiver + 'ibkr/SPY/15')).status, 403)
  assert.equal((await fetch(receiver + 'ibkr/SPY/2', chart)).status, 400)
  assert.equal((await fetch(origin + '/ibkr/BTC/15', chart)).status, 400)
  assert.equal((await fetch(new URL('/ibkr/SPY/15', receiver), chart)).status, 404)
  const portfolio = { headers: { 'X-Sightline': 'portfolio' } }
  assert.equal((await fetch(receiver + 'portfolio', portfolio)).status, 403)
  assert.equal((await fetch(receiver + 'share-portfolio', { ...portfolio, method: 'POST' })).status, 405)
  const toggle = origin + '/share-portfolio'
  assert.equal(await (await fetch(toggle, portfolio)).json(), false)
  const headersToggle = { ...portfolio.headers, origin }
  assert.equal(await (await fetch(toggle, { method: 'POST', headers: headersToggle })).json(), true)
  assert.equal(await (await fetch(toggle, { method: 'DELETE', headers: headersToggle })).json(), false)
  assert.equal((await fetch(receiver + 'portfolio', portfolio)).status, 403)
  assert.equal((await fetch(frame)).status, 204)
  const header = Buffer.alloc(24)
  header.writeUInt32BE(0x89504e47)
  header.writeUInt32BE(576, 16)
  header.writeUInt32BE(288, 20)
  const send = { method: 'POST', headers: { origin, 'content-type': 'image/png' }, body: header }
  const endpoint = origin + '/frame'
  assert.equal((await fetch(frame, send)).status, 405)
  assert.equal((await fetch(endpoint, { ...send, headers: { origin: 'https://example.com' } })).status, 403)
  assert.equal((await fetch(endpoint, { ...send, body: 'bad frame' })).status, 400)
  assert.equal((await fetch(endpoint, send)).status, 204)
  const response = await fetch(frame)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), header)
  const headers = { 'If-None-Match': response.headers.get('ETag') }
  assert.equal((await fetch(frame, { headers })).status, 304)
  await fetch(endpoint, { method: 'DELETE', headers: { origin } })
  assert.equal((await fetch(frame)).status, 204)
})
