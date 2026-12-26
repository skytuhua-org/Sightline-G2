import test from 'node:test'
import assert from 'node:assert/strict'
import { parseFlex, syncFlex } from '../src/flex.ts'

class XmlNode {
  constructor(tagName, attributes = {}) {
    this.tagName = tagName
    this.attributes = attributes
    this.children = []
    this.text = ''
  }
  get textContent() {
    return this.text + this.children.map(child => child.textContent).join('')
  }
  getAttribute(name) {
    return this.attributes[name] ?? null
  }
  *walk() {
    for (const child of this.children) {
      yield child
      yield* child.walk()
    }
  }
  querySelectorAll(selector) {
    const attribute = /^\[(.+)\]$/.exec(selector)?.[1]
    return [...this.walk()].filter(node => attribute
      ? node.getAttribute(attribute) !== null
      : node.tagName === selector)
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

// Tiny fixture parser for the simple, controlled XML shapes in these tests.
// Production XML parsing remains the browser DOMParser seam injected below.
function parseXml(text) {
  const document = new XmlNode('#document')
  const stack = [document]
  for (const token of text.match(/<[^>]+>|[^<]+/g) ?? []) {
    if (token.startsWith('</')) {
      const closed = stack.pop()
      assert.equal(closed?.tagName, token.slice(2, -1).trim(), 'balanced fixture XML')
    } else if (token.startsWith('<')) {
      if (token.startsWith('<?')) continue
      const selfClosing = token.endsWith('/>')
      const inner = token.slice(1, selfClosing ? -2 : -1).trim()
      const tagName = inner.split(/\s/, 1)[0]
      const attributes = {}
      for (const match of inner.matchAll(/([\w.-]+)="([^"]*)"/g)) attributes[match[1]] = match[2]
      const node = new XmlNode(tagName, attributes)
      stack.at(-1).children.push(node)
      if (!selfClosing) stack.push(node)
    } else {
      stack.at(-1).text += token.trim()
    }
  }
  assert.equal(stack.length, 1, 'balanced fixture XML')
  return document
}

function eventLoopTurn() {
  return new Promise(resolve => setImmediate(resolve))
}

function reportXml({
  positions = '<OpenPositions/>', summary = '<EquitySummaryByReportDateInBase reportDate="20261211" total="12345" cash="1500"/>',
  extra = ''
} = {}) {
  return `<FlexQueryResponse><FlexStatements><FlexStatement toDate="20261211">
<AccountInformation accountId="U123" currency="USD"/>${extra}
<EquitySummaryInBase>${summary}</EquitySummaryInBase>
${positions ?? ''}</FlexStatement></FlexStatements></FlexQueryResponse>`
}

test('Flex accepts valid zero-position reports when OpenPositions is absent or empty', () => {
  for (const positions of [undefined, '<OpenPositions/>', '<OpenPositions></OpenPositions>']) {
    const portfolio = parseFlex(reportXml({ positions }), parseXml)
    assert.equal(portfolio.period, '2026-12-11')
    assert.equal(portfolio.currency, 'USD')
    assert.equal(portfolio.net, 12345)
    assert.equal(portfolio.cash, 1500)
    assert.deepEqual(portfolio.holdings, [])
  }
})

test('Flex zero-position allowance keeps single-account and summary validation strict', () => {
  assert.throws(() => parseFlex(reportXml({
    positions: undefined, extra: '<AccountInformation accountId="U456" currency="USD"/>'
  }), parseXml), /single-account/)
  assert.throws(() => parseFlex(reportXml({ positions: undefined, summary: '' }), parseXml), /single-account/)
  assert.throws(() => parseFlex(reportXml({ positions: '<OpenPositions/><OpenPositions/>' }), parseXml), /single-account/)
  assert.throws(() => parseFlex(reportXml({
    positions: undefined,
    summary: '<EquitySummaryByReportDateInBase reportDate="20261210" total="12345"/>'
  }), parseXml), /single-account/)
})

test('Flex sync accepts bounded alphanumeric token, query and reference values', async t => {
  const bodies = [
    '<Response><ErrorCode>1020</ErrorCode></Response>',
    '<Response><ReferenceCode>REFabc123</ReferenceCode></Response>',
    reportXml({ positions: undefined })
  ]
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(new URL(url))
    return { ok: true, text: async () => bodies.shift() }
  })
  const controller = new AbortController()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = syncFlex('abcDEF123456', 'Q123ABC', controller.signal, parseXml)
  // Let each fetch promise chain reach its wait before advancing that exact production delay.
  await eventLoopTurn()
  t.mock.timers.tick(1200)
  await eventLoopTurn()
  t.mock.timers.tick(2000)
  const portfolio = await pending
  assert.equal(portfolio.net, 12345)
  assert.deepEqual(portfolio.holdings, [])
  assert.equal(urls.length, 3)
  assert.deepEqual(urls.map(url => url.searchParams.get('t')), [null, 'abcDEF123456', 'abcDEF123456'])
  assert.deepEqual(urls.map(url => url.searchParams.get('q')), [null, 'Q123ABC', 'REFabc123'])
})

test('Flex credential validation remains bounded and alphanumeric', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('network must not be called') })
  for (const [token, query] of [
    ['abcDEF123456', 'Q123-ABC'], ['abcDEF123456', 'Q123 ABC'], ['abcDEF123456', 'Q12345678901234567'],
    ['abcDEF12345', 'Q123'], ['abcDEF123456-', 'Q123'], ['a'.repeat(129), 'Q123']
  ]) {
    await assert.rejects(syncFlex(token, query, new AbortController().signal, parseXml), /Enter your Flex Query ID/)
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('Flex request abort propagates the intentional reason instead of a network failure', async t => {
  t.mock.method(globalThis, 'fetch', (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
  }))
  const controller = new AbortController()
  const pending = syncFlex('123456789012', '12345', controller.signal)
  const outcome = assert.rejects(pending, reason => reason === 'intentional-test-abort')
  controller.abort('intentional-test-abort')
  await outcome
})
