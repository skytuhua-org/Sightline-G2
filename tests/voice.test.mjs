import test from 'node:test'
import assert from 'node:assert/strict'
import { AudioInputSource } from '@evenrealities/even_hub_sdk'
import {
  deepgramListenUrl, hasUnknownWords, parseSpokenNumber, parseVoiceHolding,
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

test('a spoken price is read exactly or asked for, never misread', () => {
  const ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
    'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
  const small = n => n < 20 ? ones[n] : (tens[Math.floor(n / 10)] + ' ' + ones[n % 10]).trim()
  const words = (n, and = ' ') => {
    const parts = []
    if (n >= 1000) parts.push(ones[Math.floor(n / 1000)] + ' thousand')
    if (n % 1000 >= 100) parts.push(ones[Math.floor(n % 1000 / 100)] + ' hundred')
    const rest = small(n % 100)
    return parts.join(' ') + (rest ? (parts.length ? and : '') + rest : '')
  }
  const read = price => parseVoiceHolding('ten shares of Apple at ' + price)
  const exact = (phrase, price) => assert.deepEqual(read(phrase), { symbol: 'AAPL', quantity: 10, price }, phrase)
  const safe = (phrase, price) => {
    const result = read(phrase)
    assert.equal(result.quantity, 10, phrase)
    assert.ok(result.price === undefined || result.price === price, phrase + ' read as ' + result.price)
  }
  for (let n = 1; n < 10000; n += n < 130 ? 1 : 23) {
    exact(words(n), n)
    exact(words(n, ' and ') + ' dollars', n)
    for (const cents of [1, 5, 10, 12, 25, 50, 99]) {
      const price = Number((n + cents / 100).toFixed(2))
      exact(words(n) + ' dollars and ' + small(cents) + ' cents', price)
      exact(n + ' dollars ' + cents + ' cents', price)
      exact(n + ' and ' + cents + ' cents', price)
      exact('$' + price.toFixed(2), price)
      if (cents >= 10) {
        exact(words(n) + ' point ' + small(cents), price)
        exact(n + ' point ' + cents, price)
        safe(words(n) + ' dollars ' + small(cents), price)
        safe(n + ' dollars and ' + small(cents), price)
        if (n % 100) safe(words(n) + ' ' + small(cents), price)
      }
      if (n % 100) safe(words(n) + ' and ' + small(cents) + ' cents', price)
      if (n > 100 && n < 1000 && n % 100) {
        // "one thirty five", "one oh five", with every way of adding cents
        const short = ones[Math.floor(n / 100)] + ' ' + (n % 100 < 10 ? 'oh ' : '') + small(n % 100)
        safe(short, n)
        for (const tail of [small(cents), 'and ' + cents + ' cents', cents + ' cents', 'point ' + cents,
          'point ' + small(cents), 'dollars and ' + small(cents) + ' cents', 'dollars ' + cents]) {
          if (cents >= 10 || !tail.includes('point')) safe(short + ' ' + tail, price)
        }
      }
    }
  }
  // Every way of saying the whole part, with every way of saying the decimals, in every position.
  const digit = n => ['zero', ...ones.slice(1, 10)][n]
  for (const n of [7, 20, 105, 135, 1250]) {
    for (let cents = 0; cents < 100; cents++) {
      const pair = String(cents).padStart(2, '0')
      const [a, b] = [Number(pair[0]), Number(pair[1])]
      const price = Number(n + '.' + pair)
      const decimals = [pair, digit(a) + ' ' + digit(b)]
      if (!a) decimals.push('oh ' + digit(b), 'oh ' + b, 'zero ' + b)
      if (!b) decimals.push(String(a), digit(a), digit(a) + ' oh')
      if (cents >= 10) decimals.push(small(cents))
      for (const whole of [String(n), words(n), words(n, ' and ')]) {
        for (const decimal of decimals) {
          const spoken = whole + ' point ' + decimal
          exact(spoken, price)
          assert.equal(parseSpokenNumber(spoken), price, spoken)
          assert.deepEqual(parseVoiceHolding(spoken + ' shares of Apple at 20'),
            { symbol: 'AAPL', quantity: price, price: 20 }, spoken)
          assert.deepEqual(parseVoiceHolding('Apple 10 ' + spoken), { symbol: 'AAPL', quantity: 10, price }, spoken)
        }
      }
    }
  }
  exact('0 point oh five', 0.05)
  // Punctuation after a label belongs to the label, and "per share" is about the price.
  for (const phrase of ['Apple. Quantity, 10. Price per share 135.', 'Apple, number of shares, 10, price per share, 135',
    'Apple. Price, 135. Quantity, 10.', 'Apple. Price, 135. Shares, 10.', 'Price of Apple, 135. Quantity: 10',
    '135 per share, 10 Apple', '135 a share 10 Apple', 'Apple 135 per share 10', 'Apple 10, per share $135', 'Apple $135, per share, 10', 'Apple 135, per share, 10 shares', 'Apple, 135 dollars per share, 10.',
    '135 per share 10 shares of Apple', 'Apple at $135 a share 10', 'Apple 10 shares, share price, 135', 'Apple at 135 10 shares', 'Apple, price is, 135, quantity is, 10']) {
    assert.deepEqual(parseVoiceHolding(phrase), { symbol: 'AAPL', quantity: 10, price: 135 }, phrase)
  }
  assert.equal(parseVoiceHolding('Apple 10, per share 135').price, undefined)
  assert.deepEqual(parseVoiceHolding('135 per share, 10.'), { symbol: undefined, quantity: 10, price: 135 })
  assert.deepEqual(parseVoiceHolding('Share price, 135.'), { symbol: undefined, quantity: undefined, price: 135 })
  assert.equal(parseVoiceHolding('one thirty five shares, 20').quantity, undefined)
  assert.deepEqual(parseVoiceHolding('Apple 135 dollars'), { symbol: 'AAPL', quantity: undefined, price: 135 })
  assert.deepEqual(parseVoiceHolding('135.50 dollars Apple 10 shares'), { symbol: 'AAPL', quantity: 10, price: 135.5 })
  exact('one thousand, two hundred and fifty', 1250)
  assert.deepEqual(parseVoiceHolding('Apple at twenty, one hundred and fifty shares'),
    { symbol: 'AAPL', quantity: 150, price: 20 })
  assert.deepEqual(parseVoiceHolding('Apple ninety nine dollars and twenty five cents'),
    { symbol: 'AAPL', quantity: undefined, price: 99.25 })
  // A decimal before the name must not shift which words belong to the stock.
  for (const [phrase, symbol] of [['2.75 Apple 135', 'AAPL'], ['2.75 BRK.B 135', 'BRK.B'],
    ['2.75 units of S&P 500 @ one hundred thirty five', 'SPY'], ['$135 AT&T 2.75 shares', 'T'],
    ['2.75 Visa one hundred thirty five', 'V'], ['2.75 Ford shares at 135', 'F'], ['2.75 ZM shares @ 135', 'ZM'],
    ['Visa at one hundred and thirty five, 2.75 shares', 'V'], ['ZM. Price $135. 2.75 shares.', 'ZM']]) {
    assert.deepEqual(parseVoiceHolding(phrase), { symbol, quantity: 2.75, price: 135 }, phrase)
  }
  for (const half of ['.50', '$.50', '50¢', 'zero point five']) exact(half, 0.5)
  for (const phrase of ['one hundred and fifty cents', 'one hundred and a hundred', 'one thousand oh hundred',
    'two thousand fifty hundred', 'zero hundred', 'point five', 'a dollar fifty', '135 and a half', 'two million',
    '100 point 5 5', 'one hundred 35', '1.5k', '135.50 and 5 cents']) {
    assert.equal(read(phrase).price, undefined, phrase)
  }
  assert.deepEqual(parseVoiceHolding('one hundred 35 shares of Apple at 20'),
    { symbol: 'AAPL', quantity: undefined, price: undefined })
  exact('fifty cents', 0.5)
  exact('one hundred point 5', 100.5)
  assert.equal(parseSpokenNumber('twenty and five cents'), 20.05)
})

test('a newer G2 capture keeps the microphone when an interrupted one opens late', async t => {
  const prevWS = globalThis.WebSocket
  globalThis.WebSocket = class { readyState = 0; send() {} close() {} }
  t.after(() => {
    globalThis.WebSocket = prevWS
    setVoiceKey('')
  })
  setVoiceKey('key')
  const mic = [], opens = []
  const bridge = {
    onEvenHubEvent: () => () => {},
    audioControl: open => {
      mic.push(open)
      return open ? new Promise(resolve => opens.push(() => resolve(true))) : Promise.resolve(true)
    }
  }
  const first = startVoiceCapture({ bridge, source: 'glasses' })
  stopVoice()
  const second = startVoiceCapture({ bridge, source: 'glasses' })
  opens[1]()
  const session = await second
  opens[0]()
  await assert.rejects(first, /cancelled/)
  assert.deepEqual(mic, [true, true])
  stopVoice()
  assert.deepEqual(mic, [true, true, false])
  await assert.rejects(session.finish())
})

test('cancelling while recognizing ignores the late result, and a bare number fills the missing price', async t => {
  let socket
  const prevWS = globalThis.WebSocket
  globalThis.WebSocket = class {
    readyState = 1
    constructor() { socket = this }
    send() {}
    close() { this.readyState = 3 }
    say(transcript) {
      this.onmessage({ data: JSON.stringify({ is_final: true, channel: { alternatives: [{ transcript }] } }) })
      this.onclose({ code: 1000 })
    }
  }
  t.after(() => {
    globalThis.WebSocket = prevWS
    setVoiceKey('')
  })
  setVoiceKey('key')
  let listener, menu, backs = 0
  const picked = []
  const flows = createG2VoiceFlows({
    getBridge: () => ({ audioControl: async () => true, onEvenHubEvent: cb => { listener = cb; return () => {} } }),
    openMenu: (panel, choices) => { menu = { panel, choices } },
    goBack: () => { backs++ },
    onSelectSymbol: symbol => picked.push(symbol)
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 5))
  const finish = async () => {
    await settle()
    socket.onopen()
    listener({ audioEvent: { audioPcm: new Uint8Array([1, 2]) } })
    menu.choices[0][1]()
    await settle()
  }
  flows.startVoiceSearch()
  await finish()
  assert.equal(menu.panel.title, 'Recognizing…')
  menu.choices[0][1]()
  socket.say('Apple')
  await settle()
  assert.equal(backs, 1)
  assert.deepEqual(picked, [])
  assert.equal(menu.panel.title, 'Recognizing…', 'no Try again screen after cancelling')

  flows.startVoiceHolding({ symbol: 'AAPL', quantity: 10 })
  await finish()
  socket.say('135.50')
  await settle()
  assert.deepEqual(menu.panel.rows.slice(0, 2), [['Quantity', '10'], ['Price', '$135.50']])
  flows.stop()

  flows.startVoiceHolding({ symbol: 'AAPL', quantity: 10 })
  await finish()
  socket.say('200.50 per share')
  await settle()
  assert.deepEqual(menu.panel.rows[1], ['Price', '$200.50'])
  flows.stop()
})

test('a price written like a time is asked for, not read as two numbers', () => {
  assert.deepEqual(parseVoiceHolding('10 shares of Apple at 1:35'), { symbol: 'AAPL', quantity: 10, price: undefined })
  assert.deepEqual(parseVoiceHolding('Apple at 1:35'), { symbol: 'AAPL', quantity: undefined, price: undefined })
  assert.equal(parseSpokenNumber('1:35'), undefined)
})

test('a name the app does not know is noticed', () => {
  assert.equal(hasUnknownWords('Add 10 shares of Rigetti at 12'), true)
  for (const phrase of ['10 shares at one hundred and thirty five dollars', '135.50', 'Add 10 more at $12.', 'quantity, ten']) {
    assert.equal(hasUnknownWords(phrase), false, phrase)
  }
})

function voiceHost(t, audioControl) {
  const previous = globalThis.WebSocket
  const host = { mic: [], sockets: [] }
  globalThis.WebSocket = class {
    readyState = 1
    constructor() { host.sockets.push(this) }
    send() {}
    close() { this.readyState = 3 }
  }
  t.after(() => {
    stopVoice()
    globalThis.WebSocket = previous
    setVoiceKey('')
  })
  setVoiceKey('key')
  host.bridge = {
    onEvenHubEvent: listener => { host.speak = () => listener({ audioEvent: { audioPcm: new Uint8Array([1, 2]) } }); return () => {} },
    audioControl: open => { host.mic.push(open); return audioControl(open, host.mic.length) }
  }
  host.say = (transcript, socket = host.sockets.at(-1)) =>
    socket.onmessage({ data: JSON.stringify({ is_final: true, channel: { alternatives: [{ transcript }] } }) })
  return host
}

test('a connection lost while speaking is an error, not a finished phrase', async t => {
  const host = voiceHost(t, async () => true)
  const session = await startVoiceCapture({ bridge: host.bridge, source: 'glasses' })
  host.sockets[0].onopen()
  host.speak()
  host.say('Add 10 shares of Apple at 100')
  host.sockets[0].onclose({ code: 1006 })
  await assert.rejects(session.finish(), /connection was lost/i)
  assert.equal(host.mic.at(-1), false)
})

test('a microphone that opens late after a newer one failed is closed again', async t => {
  const opens = []
  const host = voiceHost(t, open => open ? new Promise(resolve => opens.push(resolve)) : Promise.resolve(true))
  const first = startVoiceCapture({ bridge: host.bridge, source: 'glasses' })
  const second = startVoiceCapture({ bridge: host.bridge, source: 'glasses' })
  opens[1](false)
  await assert.rejects(second, /Microphone unavailable/)
  opens[0](true)
  await assert.rejects(first, /cancelled/)
  assert.deepEqual(host.mic, [true, true, false])
})

test('a host that never confirms closing the microphone does not hold up the result', async t => {
  const host = voiceHost(t, open => open ? Promise.resolve(true) : new Promise(() => {}))
  const session = await startVoiceCapture({ bridge: host.bridge, source: 'glasses' })
  host.sockets[0].onopen()
  host.speak()
  host.say('Apple')
  const result = session.finish()
  await new Promise(resolve => setImmediate(resolve))
  host.sockets[0].onclose({ code: 1000 })
  assert.equal(await result, 'Apple')
})

test('whoever started a capture hears about it being cancelled elsewhere', async t => {
  const host = voiceHost(t, async () => true)
  let cancelled = 0
  await startVoiceCapture({ bridge: host.bridge, source: 'glasses', onCancel: () => { cancelled++ } })
  stopVoice()
  stopVoice()
  assert.equal(cancelled, 1)
})

test('G2 voice holdings accept corrections and stop after a phrase that adds nothing', async t => {
  const host = voiceHost(t, async () => true)
  let menu
  const flows = createG2VoiceFlows({
    getBridge: () => host.bridge, openMenu: (panel, choices) => { menu = { panel, choices } }, goBack() {}
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 5))
  async function speak(phrase) {
    await settle()
    host.sockets.at(-1).onopen()
    host.speak()
    menu.choices[0][1]()
    await settle()
    host.say(phrase)
    host.sockets.at(-1).onclose({ code: 1000 })
    await settle()
  }
  flows.startVoiceHolding()
  await speak('10 shares of Apple')
  assert.equal(menu.panel.title, 'Listening…')
  await speak('Microsoft 20 shares at 400')
  assert.equal(menu.panel.title, 'MSFT')
  assert.deepEqual(menu.panel.rows.slice(0, 2), [['Quantity', '20'], ['Price', '$400.00']])

  flows.startVoiceHolding({ symbol: 'AAPL', quantity: 10 })
  await speak('so what are we having for dinner')
  assert.equal(menu.panel.title, 'Try again')
  assert.equal(host.mic.at(-1), false, 'the microphone stays closed until asked for')
})
