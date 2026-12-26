import test from 'node:test'
import assert from 'node:assert/strict'
import { AudioInputSource } from '@evenrealities/even_hub_sdk'
import {
  deepgramListenUrl, parseSpokenNumber, parseVoiceHolding,
  setVoiceKey, startVoiceCapture, stopVoice, voiceEnabled
} from '../src/voice.ts'
import { createG2VoiceFlows } from '../src/g2Voice.ts'

test('parseVoiceHolding extracts stock, quantity, and price from natural spoken phrases and number words', () => {
  assert.deepEqual(parseVoiceHolding('Add 10 shares of NVDA at 135.50'), {
    symbol: 'NVDA', quantity: 10, price: 135.5
  })
  assert.deepEqual(parseVoiceHolding('Buy 25 Apple at $220.25'), {
    symbol: 'AAPL', quantity: 25, price: 220.25
  })
  assert.deepEqual(parseVoiceHolding('Palantir 50 shares price 82.40'), {
    symbol: 'PLTR', quantity: 50, price: 82.4
  })
  assert.deepEqual(parseVoiceHolding('TSLA price 250 quantity 4'), {
    symbol: 'TSLA', quantity: 4, price: 250
  })
  assert.deepEqual(parseVoiceHolding('Add 10 shares of S&P 500 at 590.25'), {
    symbol: 'SPY', quantity: 10, price: 590.25
  })
  assert.deepEqual(parseVoiceHolding('ten shares of Microsoft at four hundred twenty five point five'), {
    symbol: 'MSFT', quantity: 10, price: 425.5
  })
  assert.deepEqual(parseVoiceHolding('Palantir'), {
    symbol: 'PLTR', quantity: undefined, price: undefined
  })
  assert.deepEqual(parseVoiceHolding('15 shares at 82.40'), {
    symbol: undefined, quantity: 15, price: 82.4
  })
  assert.deepEqual(parseVoiceHolding('Add 1,500 shares of NVDA at 1,250.50'), {
    symbol: 'NVDA', quantity: 1500, price: 1250.5
  })
  assert.deepEqual(parseVoiceHolding('Buy 1,000,000 Ford at $12'), {
    symbol: 'F', quantity: 1000000, price: 12
  })
  assert.deepEqual(parseVoiceHolding('Apple, 10, 135.50'), {
    symbol: 'AAPL', quantity: 10, price: 135.5
  })
  assert.deepEqual(parseVoiceHolding('ten shares of Palantir at 135 dollars and 5 cents'), {
    symbol: 'PLTR', quantity: 10, price: 135.05
  })
  assert.deepEqual(parseVoiceHolding('10 Palantir at $135 and fifty cents'), {
    symbol: 'PLTR', quantity: 10, price: 135.5
  })
  assert.deepEqual(parseVoiceHolding('add 10 shares of Palantir for 50 cents'), {
    symbol: 'PLTR', quantity: 10, price: 0.5
  })
  // "One thirty five fifty" could mean several prices, so ask instead of summing it to 86.
  assert.deepEqual(parseVoiceHolding('ten shares of Apple at one thirty five fifty'), {
    symbol: 'AAPL', quantity: 10, price: undefined
  })
  for (const price of ['one thirty five point five', 'one thirty five point twenty five',
    'one thirty five dollars and fifty cents', 'one thirty five dollars and five cents']) {
    assert.deepEqual(parseVoiceHolding('ten shares of Apple at ' + price),
      { symbol: 'AAPL', quantity: 10, price: undefined }, price)
  }
  assert.deepEqual(parseVoiceHolding('ten shares of Apple at a hundred dollars and fifty cents'), {
    symbol: 'AAPL', quantity: 10, price: 100.5
  })
  assert.deepEqual(parseVoiceHolding('a hundred shares of Apple at 135 and 50 cents'), {
    symbol: 'AAPL', quantity: 100, price: 135.5
  })
  assert.equal(parseSpokenNumber('one hundred oh five'), 105)
  assert.equal(parseSpokenNumber('one thousand oh five'), 1005)
  assert.equal(parseSpokenNumber('one hundred zero five'), 105)
  assert.equal(parseSpokenNumber('zero point five'), 0.5)
  assert.equal(parseSpokenNumber('two hundred thousand'), 200000)
  assert.equal(parseSpokenNumber('one oh five'), undefined)
  assert.equal(parseSpokenNumber('one hundred and thirty five'), 135)
  assert.equal(parseSpokenNumber('two thousand five hundred twelve'), 2512)
  assert.equal(parseSpokenNumber('twenty five point five'), 25.5)
  assert.equal(parseSpokenNumber('$185.40'), 185.4)
})

test('Deepgram WebSocket streams G2 linear16 PCM with subprotocol token auth and releases mic in finally', async t => {
  const sockets = []
  class FakeWebSocket {
    static OPEN = 1
    constructor(url, protocols) {
      this.url = String(url)
      this.protocols = protocols
      this.readyState = 0
      this.sent = []
      sockets.push(this)
    }
    send(payload) {
      this.sent.push(payload)
      if (typeof payload === 'string' && JSON.parse(payload).type === 'CloseStream') {
        this.onmessage?.({
          data: JSON.stringify({
            type: 'Results',
            is_final: true,
            channel: { alternatives: [{ transcript: 'Add 15 Palantir at 82.50' }] }
          })
        })
        this.readyState = 3
        this.onclose?.({ code: 1000 })
      }
    }
    close() {
      this.readyState = 3
      this.onclose?.({ code: 1000 })
    }
  }
  const prevWS = globalThis.WebSocket
  globalThis.WebSocket = FakeWebSocket
  t.after(() => {
    globalThis.WebSocket = prevWS
    setVoiceKey('')
  })

  assert.equal(voiceEnabled(), false)
  setVoiceKey('  dg_test_secret_key  ')
  assert.equal(voiceEnabled(), true)

  const audioCalls = []
  let hubListener
  const bridge = {
    async audioControl(open, source) {
      audioCalls.push([open, source])
      return true
    },
    onEvenHubEvent(cb) {
      hubListener = cb
      return () => { hubListener = undefined }
    }
  }

  const session = await startVoiceCapture({ bridge, source: 'glasses' })
  assert.equal(sockets.length, 1)
  assert.deepEqual(sockets[0].protocols, ['token', 'dg_test_secret_key'])
  assert.match(sockets[0].url, /^wss:\/\/api\.deepgram\.com\/v1\/listen\?/)
  assert.match(sockets[0].url, /encoding=linear16/)
  assert.match(sockets[0].url, /sample_rate=16000/)
  assert.match(sockets[0].url, /numerals=true/)
  assert.deepEqual(audioCalls, [[true, AudioInputSource.Glasses]])

  // Frame arriving before socket opens is buffered and not lost!
  hubListener({ audioEvent: { audioPcm: new Uint8Array([1, 2, 3, 4]), source: AudioInputSource.Glasses } })
  sockets[0].readyState = 1
  sockets[0].onopen?.()
  hubListener({ audioEvent: { audioPcm: new Uint8Array([5, 6, 7, 8]), source: AudioInputSource.Glasses } })

  const transcript = await session.finish()
  assert.equal(transcript, 'Add 15 Palantir at 82.50')
  assert.deepEqual(audioCalls, [[true, AudioInputSource.Glasses], [false, undefined]])
  assert.equal(hubListener, undefined)
  assert.equal(sockets[0].sent.filter(item => item instanceof Uint8Array).length, 2)

  stopVoice()
  setVoiceKey('')
  assert.equal(voiceEnabled(), false)
  assert.match(deepgramListenUrl(false), /model=nova-3/)
  assert.doesNotMatch(deepgramListenUrl(false), /encoding=linear16/)
})

test('finishing before the Deepgram socket opens still sends the audio and closes the stream', async t => {
  let socket
  const prevWS = globalThis.WebSocket
  globalThis.WebSocket = class {
    readyState = 0
    sent = []
    constructor() { socket = this }
    send(payload) {
      this.sent.push(payload)
      if (typeof payload !== 'string') return
      this.onmessage({ data: JSON.stringify({ is_final: true, channel: { alternatives: [{ transcript: 'Palantir' }] } }) })
      this.readyState = 3
      this.onclose({ code: 1000 })
    }
    close() { this.readyState = 3 }
  }
  t.after(() => {
    globalThis.WebSocket = prevWS
    setVoiceKey('')
  })
  setVoiceKey('key')
  let listener
  const session = await startVoiceCapture({
    source: 'glasses',
    bridge: { audioControl: async () => true, onEvenHubEvent(cb) { listener = cb; return () => {} } }
  })
  listener({ audioEvent: { audioPcm: new Uint8Array([1, 2]) } })
  const transcript = session.finish()
  await new Promise(resolve => setTimeout(resolve, 5))
  socket.readyState = 1
  socket.onopen()
  assert.equal(await transcript, 'Palantir')
  assert.deepEqual(socket.sent, [new Uint8Array([1, 2]), JSON.stringify({ type: 'CloseStream' })])
})

test('interrupting a G2 capture leaves the Listening screen instead of stranding it', async t => {
  const prevWS = globalThis.WebSocket
  globalThis.WebSocket = class { readyState = 0; send() {} close() {} }
  t.after(() => {
    globalThis.WebSocket = prevWS
    setVoiceKey('')
  })
  setVoiceKey('key')
  let backs = 0
  const titles = [], mic = []
  const flows = createG2VoiceFlows({
    getBridge: () => ({ audioControl: async open => { mic.push(open); return true }, onEvenHubEvent: () => () => {} }),
    openMenu: panel => titles.push(panel.title),
    goBack: () => { backs++ }
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 5))
  flows.startVoiceSearch()
  await settle()
  assert.deepEqual(titles, ['Listening…'])
  flows.interrupt()
  flows.interrupt()
  await settle()
  assert.equal(backs, 1)
  assert.deepEqual(mic, [true, false])

  // Interrupted while the microphone is still opening: no late Listening screen, no open microphone.
  flows.startVoiceSearch()
  flows.interrupt()
  await settle()
  assert.equal(backs, 2)
  assert.deepEqual(titles, ['Listening…'])
  assert.deepEqual(mic, [true, false, true, false])
})
