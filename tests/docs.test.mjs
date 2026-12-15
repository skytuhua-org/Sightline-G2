import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const readme = readFileSync('README.md', 'utf8')

test('README preserves the reviewed public privacy wording', () => {
  assert.ok(readme.includes(
    'Sightline has no accounts, no backend and no analytics. Portfolios come from broker CSV/XML exports you import yourself, or from an optional read-only IBKR Flex sync. Your portfolio data is never uploaded anywhere; the only outbound traffic is price lookups (stock symbols) to Fintable or Finnhub, Flex tokens to IBKR, and charts you choose to open on TradingView. See [Privacy and data flow](#privacy-and-data-flow).'
  ))
  assert.ok(readme.includes(
    '| Finnhub API key | Memory only — paused while the page is hidden; forgotten when quotes stop or the page closes | Finnhub only, in request URLs |'
  ))
  assert.ok(readme.includes(
    '| Stock symbols you view or hold | — | Fintable (chart history, overview, movers, price-alert checks), Finnhub (live quotes, if enabled) |'
  ))
  assert.ok(readme.includes(
    '| External links you open | — | TradingView chart URLs can include the symbol; GitHub support receives no app data |'
  ))
})
