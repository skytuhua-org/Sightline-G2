import { catalogEntries, hasCryptoTerm, normalizeTicker } from './stocks.ts'

// Common English words that happen to be 1–4 letter US tickers (e.g. V, T, F, C, O, NOW, ALL, COST, LOW, APP, ARM, NET).
// They still match when entered alone or explicitly capitalized, never as casual lowercase words in a sentence.
const ambiguousWords = new Set([
  'a', 'c', 'f', 'o', 't', 'v',
  'an', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'in', 'is', 'it', 'me', 'my', 'no', 'of', 'oh', 'ok', 'on', 'or', 'so', 'to', 'up', 'us', 'we',
  'add', 'all', 'and', 'app', 'are', 'arm', 'bar', 'buy', 'can', 'cat', 'cop', 'day', 'for', 'get', 'has', 'had', 'him', 'his', 'how', 'its', 'let',
  'lin', 'low', 'may', 'net', 'new', 'not', 'now', 'off', 'old', 'one', 'out', 'own', 'pep', 'put', 'run', 'sap', 'say', 'see', 'set', 'she', 'ten',
  'tgt', 'the', 'too', 'top', 'try', 'two', 'use', 'vst', 'way', 'who', 'why', 'win', 'yes', 'yet', 'you',
  'bars', 'cash', 'cost', 'dell', 'ford', 'gold', 'high', 'hims', 'hold', 'hood', 'line', 'list', 'live', 'more', 'next', 'open', 'pins', 'roku', 'shop', 'show', 'snap', 'snow', 'spot', 'team', 'uber', 'visa', 'work'
])

function canonicalPhrase(text: string) {
  return text.toLowerCase().replaceAll('&', ' and ').replace(/[^a-z0-9]+/g, ' ').trim()
}

interface SpanMatch {
  symbol: string
  start: number
  end: number
}

function findPhraseSpan(words: string[], targetWords: string[]): [number, number] | undefined {
  if (!targetWords.length || targetWords.length > words.length) return undefined
  for (let i = 0; i <= words.length - targetWords.length; i++) {
    let ok = true
    for (let j = 0; j < targetWords.length; j++) {
      if (words[i + j] !== targetWords[j]) {
        ok = false
        break
      }
    }
    if (ok) return [i, i + targetWords.length - 1]
  }
  return undefined
}

export interface MarketMatch {
  symbol: string
  stripped: string
}

export function matchMarketSpan(transcript: string): MarketMatch | undefined {
  const raw = transcript.trim()
  if (!raw || hasCryptoTerm(raw)) return undefined

  const entries = catalogEntries()
  const single = normalizeTicker(raw)
  if (single && entries.some(entry => entry.symbol === single)) return { symbol: single, stripped: '' }

  const phrase = canonicalPhrase(raw)
  if (!phrase) return undefined
  const words = phrase.split(/\s+/)
  // Whole words only: the T in "T-Mobile" or "T. Rowe" is not AT&T.
  const explicitUpperTokens = new Set(/[a-z]/.test(raw)
    ? raw.replace(/\.$/, '').split(/\s+/).map(word => word.replace(/^[($]+|[,;:!?)]+$/g, ''))
      .filter(word => /^[A-Z]{1,5}(?:\.[A-Z])?$/.test(word))
    : [])

  const matches: SpanMatch[] = []
  for (const entry of entries) {
    const tickerLower = canonicalPhrase(entry.symbol)
    const tickerWords = tickerLower.split(/\s+/)
    const spelledWords = entry.symbol.replace(/[^A-Za-z0-9]/g, '').toLowerCase().split('')
    const candidates: string[][] = []

    if (!ambiguousWords.has(tickerLower) || explicitUpperTokens.has(entry.symbol)) {
      candidates.push(tickerWords)
    }
    if (spelledWords.length >= 2) candidates.push(spelledWords)
    for (const alias of entry.aliases ?? []) {
      const aliasWords = canonicalPhrase(alias).split(/\s+/).filter(Boolean)
      if (aliasWords.length) candidates.push(aliasWords)
    }
    const cleanName = canonicalPhrase(entry.name)
    if (cleanName && cleanName !== tickerLower) {
      candidates.push(cleanName.split(/\s+/))
    }

    let best: [number, number] | undefined
    for (const candidate of candidates) {
      const span = findPhraseSpan(words, candidate)
      if (span && (!best || (span[1] - span[0]) > (best[1] - best[0]))) best = span
    }
    if (best) matches.push({ symbol: entry.symbol, start: best[0], end: best[1] })
  }

  // Drop matches whose word span is strictly contained inside a longer match (e.g. "Vanguard S&P 500" -> VOO over SPY).
  const maximal = matches.filter(m => !matches.some(other =>
    other.symbol !== m.symbol &&
    other.start <= m.start && other.end >= m.end &&
    (other.end - other.start) > (m.end - m.start)
  ))
  const unique = [...new Set(maximal.map(m => m.symbol))]
  if (unique.length !== 1) return undefined
  const chosen = maximal.find(m => m.symbol === unique[0])!
  // One token can hold several phrase words: "2.75" is "2 75" and "BRK.B" is "brk b".
  // A ";" stays where the name was, so the numbers on either side of it are not read as one.
  let position = 0
  const stripped = (raw.replaceAll('&', ' and ').match(/[A-Za-z0-9.$@]+|;/g) ?? []).flatMap(token => {
    const start = position
    position += canonicalPhrase(token).split(/\s+/).filter(Boolean).length
    if (position <= chosen.start || start > chosen.end) return [token]
    return start <= chosen.start ? [';'] : []
  }).join(' ')
  return { symbol: chosen.symbol, stripped }
}

// A short code is taken as typed. "WM" is Waste Management, never a guess at Walmart.
export function typedSymbol(raw: string, suggestion?: { symbol: string, name: string }) {
  const typed = raw.trim()
  // "Home" is a word in Home Depot, not the HOME ticker.
  const named = typed.length > 3 && canonicalPhrase(suggestion?.name ?? '').split(' ').includes(typed.toLowerCase())
  const exact = !named && /^[A-Z]{1,5}(?:[. -][A-Z])?$/i.test(typed) ? normalizeTicker(raw) : undefined
  return findMarket(raw) ?? exact ?? suggestion?.symbol ?? normalizeTicker(raw)
}

export function findMarket(transcript: string): string | undefined {
  return matchMarketSpan(transcript)?.symbol
}
