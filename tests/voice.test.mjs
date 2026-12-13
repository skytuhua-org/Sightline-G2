import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { findMarket } from '../src/search.ts'
import { markets } from '../src/market.ts'
import { ibkrSymbols } from '../ibkr.mjs'
import { transcribe } from '../speech.mjs'

test('spoken names and spelled tickers select a single supported market', () => {
  for (const symbol of [...ibkrSymbols, ...markets]) {
    const expected = { symbol, ibkr: ibkrSymbols.includes(symbol) }
    assert.deepEqual(findMarket(symbol), expected)
    assert.deepEqual(findMarket('show me ' + symbol.split('').join('. ') + '.'), expected)
  }
  assert.deepEqual(findMarket('Show Tesla, please.'), { symbol: 'TSLA', ibkr: true })
  assert.deepEqual(findMarket('S&P 500'), { symbol: 'SPY', ibkr: true })
  assert.deepEqual(findMarket('Bitcoin chart'), { symbol: 'BTC', ibkr: false })
  assert.equal(findMarket('Apple and Amazon'), undefined)
  assert.equal(findMarket('Pineapple'), undefined)
})

test('G2 PCM and browser recordings use the appropriate Deepgram formats', async t => {
  const original = process.env.DEEPGRAM_API_KEY
  t.after(() => {
    if (original === undefined) delete process.env.DEEPGRAM_API_KEY
    else process.env.DEEPGRAM_API_KEY = original
  })
  const send = (status, text) => ({ status, text })
  function submit(type, size = 3200) {
    const req = Readable.from([Buffer.alloc(size)])
    req.headers = { 'content-type': type }
    return transcribe(req, send)
  }
  delete process.env.DEEPGRAM_API_KEY
  assert.equal((await submit('audio/pcm')).status, 503)
  const provider = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ results: { channels: [{ alternatives: [{ transcript: 'Show Apple' }] }] } }))
  process.env.DEEPGRAM_API_KEY = 'test-only'
  assert.equal((await submit('audio/pcm', 192002)).status, 413)
  assert.equal((await submit('text/plain')).status, 415)
  assert.equal(provider.mock.calls.length, 0)
  const output = await submit('audio/pcm')
  assert.equal(output.status, 200)
  assert.equal(findMarket(output.text).symbol, 'AAPL')
  const [url, options] = provider.mock.calls[0].arguments
  assert.equal(url.origin, 'https://api.deepgram.com')
  assert.equal(url.searchParams.get('encoding'), 'linear16')
  assert.equal(url.searchParams.get('sample_rate'), '16000')
  assert.equal(options.body.length, 3200)
  assert.equal((await submit('audio/webm;codecs=opus')).status, 200)
  assert.equal(provider.mock.calls[1].arguments[0].searchParams.has('encoding'), false)
  provider.mock.mockImplementation(async () => new Response('', { status: 401 }))
  assert.equal((await submit('audio/mp4')).status, 502)
})
