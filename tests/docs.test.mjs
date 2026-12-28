import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const readme = readFileSync('README.md', 'utf8')

test('README preserves the reviewed public privacy wording', () => {
  assert.ok(readme.includes(
    'Your portfolio data is never uploaded anywhere; the only outbound traffic is price lookups (stock symbols) to Fintable or Finnhub, Flex tokens to IBKR, optional voice audio to Deepgram when you speak a command, and charts you choose to open on TradingView. See [Privacy and data flow](#privacy-and-data-flow).'
  ))
  assert.ok(readme.includes(
    '| Finnhub API key | Memory only — paused while the page is hidden; forgotten when quotes stop or the page closes | Finnhub only, in request URLs |'
  ))
  assert.ok(readme.includes(
    '| Deepgram API key and voice clips | Key in memory only — forgotten when cleared or the page closes; short mic audio only while you actively record | Deepgram only (`api.deepgram.com`), over encrypted WebSocket |'
  ))
  assert.ok(readme.includes(
    '| Stock symbols you view or hold | — | Fintable (chart history, overview, movers, price-alert checks, ticker verification, default portfolio), Finnhub (live quotes, if enabled) |'
  ))
  assert.ok(readme.includes(
    '| External links you open | — | TradingView chart URLs can include the symbol; GitHub support receives no app data |'
  ))
  assert.equal(readme.includes('Quotes & charts'), false)
})
