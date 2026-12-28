import curated from '../ibkr-symbols.json' with { type: 'json' }

export interface StockEntry {
  readonly symbol: string
  readonly name: string
  readonly aliases?: readonly string[]
}

const cryptoPattern = /\b(bitcoin|btc|ethereum|eth|solana|sol|dogecoin|doge|ripple|xrp|cardano|crypto|cryptocurrency|kraken)\b/i

// Compact offline directory of major US-listed stocks and ETFs for zero-latency search and voice input.
const directory: readonly [symbol: string, name: string, ...aliases: string[]][] = [
  ['AAPL', 'Apple', 'apple'],
  ['MSFT', 'Microsoft', 'microsoft'],
  ['NVDA', 'NVIDIA', 'nvidia', 'n vidia'],
  ['AMZN', 'Amazon', 'amazon'],
  ['GOOGL', 'Alphabet', 'google', 'alphabet'],
  ['GOOG', 'Alphabet Class C', 'alphabet class c'],
  ['META', 'Meta Platforms', 'meta', 'facebook'],
  ['TSLA', 'Tesla', 'tesla'],
  ['AVGO', 'Broadcom', 'broadcom'],
  ['BRK.B', 'Berkshire Hathaway', 'berkshire', 'berkshire hathaway', 'brk b'],
  ['LLY', 'Eli Lilly', 'eli lilly', 'lilly'],
  ['WMT', 'Walmart', 'walmart'],
  ['JPM', 'JPMorgan Chase', 'jpmorgan', 'jp morgan', 'j p morgan'],
  ['V', 'Visa', 'visa'],
  ['MA', 'Mastercard', 'mastercard'],
  ['XOM', 'Exxon Mobil', 'exxon', 'exxon mobil'],
  ['ORCL', 'Oracle', 'oracle'],
  ['COST', 'Costco', 'costco', 'costco wholesale'],
  ['UNH', 'UnitedHealth', 'unitedhealth', 'united health'],
  ['HD', 'Home Depot', 'home depot'],
  ['PG', 'Procter & Gamble', 'procter and gamble'],
  ['NFLX', 'Netflix', 'netflix'],
  ['JNJ', 'Johnson & Johnson', 'johnson and johnson'],
  ['BAC', 'Bank of America', 'bank of america'],
  ['CRM', 'Salesforce', 'salesforce'],
  ['ABBV', 'AbbVie', 'abbvie'],
  ['CVX', 'Chevron', 'chevron'],
  ['KO', 'Coca-Cola', 'coca cola', 'coke'],
  ['MRK', 'Merck', 'merck'],
  ['WFC', 'Wells Fargo', 'wells fargo'],
  ['AMD', 'Advanced Micro Devices', 'advanced micro devices'],
  ['CSCO', 'Cisco', 'cisco'],
  ['NOW', 'ServiceNow', 'servicenow', 'service now'],
  ['PEP', 'PepsiCo', 'pepsi', 'pepsico'],
  ['PLTR', 'Palantir Technologies', 'palantir', 'palantir technologies'],
  ['IBM', 'IBM', 'international business machines'],
  ['MS', 'Morgan Stanley', 'morgan stanley'],
  ['AXP', 'American Express', 'american express', 'amex'],
  ['MCD', 'McDonald’s', 'mcdonalds', 'mc donalds'],
  ['TMO', 'Thermo Fisher', 'thermo fisher'],
  ['ISRG', 'Intuitive Surgical', 'intuitive surgical'],
  ['LIN', 'Linde', 'linde'],
  ['GE', 'GE Aerospace', 'general electric', 'ge aerospace'],
  ['DIS', 'Walt Disney', 'disney', 'walt disney'],
  ['ADBE', 'Adobe', 'adobe'],
  ['GS', 'Goldman Sachs', 'goldman', 'goldman sachs'],
  ['PM', 'Philip Morris', 'philip morris'],
  ['ABT', 'Abbott Laboratories', 'abbott'],
  ['CAT', 'Caterpillar', 'caterpillar'],
  ['QCOM', 'Qualcomm', 'qualcomm'],
  ['INTU', 'Intuit', 'intuit'],
  ['VZ', 'Verizon', 'verizon'],
  ['UBER', 'Uber Technologies', 'uber'],
  ['TXN', 'Texas Instruments', 'texas instruments'],
  ['BKNG', 'Booking Holdings', 'booking'],
  ['T', 'AT&T', 'at and t'],
  ['ANET', 'Arista Networks', 'arista', 'arista networks'],
  ['AMGN', 'Amgen', 'amgen'],
  ['BLK', 'BlackRock', 'blackrock'],
  ['PFE', 'Pfizer', 'pfizer'],
  ['RTX', 'RTX', 'raytheon'],
  ['SPGI', 'S&P Global', 's and p global'],
  ['LOW', 'Lowe’s', 'lowes'],
  ['SYK', 'Stryker', 'stryker'],
  ['HON', 'Honeywell', 'honeywell'],
  ['SCHW', 'Charles Schwab', 'charles schwab', 'schwab'],
  ['UNP', 'Union Pacific', 'union pacific'],
  ['AMAT', 'Applied Materials', 'applied materials'],
  ['NEE', 'NextEra Energy', 'nextera'],
  ['C', 'Citigroup', 'citigroup', 'citibank'],
  ['PANW', 'Palo Alto Networks', 'palo alto', 'palo alto networks'],
  ['BA', 'Boeing', 'boeing'],
  ['KKR', 'KKR', 'k k r'],
  ['APP', 'AppLovin', 'applovin', 'app lovin'],
  ['ADP', 'ADP', 'automatic data processing'],
  ['BSX', 'Boston Scientific', 'boston scientific'],
  ['DE', 'Deere & Company', 'john deere', 'deere'],
  ['GILD', 'Gilead Sciences', 'gilead'],
  ['BMY', 'Bristol Myers Squibb', 'bristol myers'],
  ['COP', 'ConocoPhillips', 'conocophillips'],
  ['VRTX', 'Vertex Pharmaceuticals', 'vertex'],
  ['MU', 'Micron Technology', 'micron'],
  ['LRCX', 'Lam Research', 'lam research'],
  ['KLAC', 'KLA', 'kla'],
  ['SBUX', 'Starbucks', 'starbucks'],
  ['NKE', 'Nike', 'nike'],
  ['LMT', 'Lockheed Martin', 'lockheed', 'lockheed martin'],
  ['MELI', 'MercadoLibre', 'mercadolibre', 'mercado libre'],
  ['CRWD', 'CrowdStrike', 'crowdstrike', 'crowd strike'],
  ['SPOT', 'Spotify', 'spotify'],
  ['CEG', 'Constellation Energy', 'constellation energy'],
  ['VST', 'Vistra', 'vistra'],
  ['GEV', 'GE Vernova', 'ge vernova', 'vernova'],
  ['COIN', 'Coinbase Global', 'coinbase'],
  ['HOOD', 'Robinhood Markets', 'robinhood'],
  ['SOFI', 'SoFi Technologies', 'sofi', 'so fi'],
  ['SHOP', 'Shopify', 'shopify'],
  ['SNOW', 'Snowflake', 'snowflake'],
  ['DDOG', 'Datadog', 'datadog', 'data dog'],
  ['NET', 'Cloudflare', 'cloudflare', 'cloud flare'],
  ['MDB', 'MongoDB', 'mongodb', 'mongo db'],
  ['ZS', 'Zscaler', 'zscaler'],
  ['TEAM', 'Atlassian', 'atlassian'],
  ['WDAY', 'Workday', 'workday'],
  ['DASH', 'DoorDash', 'doordash', 'door dash'],
  ['ABNB', 'Airbnb', 'airbnb', 'air bnb'],
  ['RBLX', 'Roblox', 'roblox'],
  ['PYPL', 'PayPal', 'paypal', 'pay pal'],
  ['XYZ', 'Block', 'square', 'block inc'],
  ['INTC', 'Intel', 'intel'],
  ['DELL', 'Dell Technologies', 'dell'],
  ['SMCI', 'Super Micro Computer', 'super micro', 'supermicro'],
  ['ARM', 'Arm Holdings', 'arm holdings'],
  ['TSM', 'Taiwan Semiconductor', 'taiwan semiconductor', 'tsmc'],
  ['ASML', 'ASML Holding', 'asml'],
  ['NVO', 'Novo Nordisk', 'novo nordisk'],
  ['SAP', 'SAP', 's a p'],
  ['AZN', 'AstraZeneca', 'astrazeneca'],
  ['TM', 'Toyota Motor', 'toyota'],
  ['SONY', 'Sony Group', 'sony'],
  ['BABA', 'Alibaba Group', 'alibaba'],
  ['PDD', 'PDD Holdings', 'pinduoduo', 'temu'],
  ['F', 'Ford Motor', 'ford', 'ford motor'],
  ['GM', 'General Motors', 'general motors'],
  ['RIVN', 'Rivian', 'rivian'],
  ['LCID', 'Lucid Group', 'lucid'],
  ['NIO', 'NIO', 'nio'],
  ['DAL', 'Delta Air Lines', 'delta airlines', 'delta air lines'],
  ['UAL', 'United Airlines', 'united airlines'],
  ['AAL', 'American Airlines', 'american airlines'],
  ['RDDT', 'Reddit', 'reddit'],
  ['HIMS', 'Hims & Hers Health', 'hims', 'hims and hers'],
  ['CAVA', 'Cava Group', 'cava'],
  ['CMG', 'Chipotle Mexican Grill', 'chipotle'],
  ['TGT', 'Target', 'target corp'],
  ['ROKU', 'Roku', 'roku'],
  ['SNAP', 'Snap', 'snapchat'],
  ['PINS', 'Pinterest', 'pinterest'],
  ['RKLB', 'Rocket Lab', 'rocket lab'],
  ['ASTS', 'AST SpaceMobile', 'ast spacemobile'],
  ['IONQ', 'IonQ', 'ionq', 'ion q'],
  ['OKLO', 'Oklo', 'oklo'],
  ['ENPH', 'Enphase Energy', 'enphase'],
  ['FSLR', 'First Solar', 'first solar'],
  ['O', 'Realty Income', 'realty income'],
  ['SPY', 'SPDR S&P 500 ETF', 's and p 500', 's p 500', 's and p five hundred'],
  ['VOO', 'Vanguard S&P 500 ETF', 'vanguard s and p 500', 'vanguard s p 500', 'vanguard 500'],
  ['IVV', 'iShares Core S&P 500 ETF', 'ishares s and p 500'],
  ['VTI', 'Vanguard Total Stock Market ETF', 'vanguard total stock market', 'total stock market'],
  ['QQQ', 'Invesco QQQ Trust', 'triple q', 'nasdaq 100', 'invesco qqq'],
  ['QQQM', 'Invesco NASDAQ 100 ETF', 'nasdaq 100 mini'],
  ['IWM', 'iShares Russell 2000 ETF', 'russell 2000', 'russell two thousand'],
  ['DIA', 'SPDR Dow Jones ETF', 'dow jones', 'diamonds etf'],
  ['SCHD', 'Schwab US Dividend Equity ETF', 'schwab dividend'],
  ['VGT', 'Vanguard Information Technology ETF', 'vanguard tech'],
  ['XLK', 'Technology Select Sector SPDR', 'tech sector'],
  ['XLF', 'Financial Select Sector SPDR', 'financial sector'],
  ['XLE', 'Energy Select Sector SPDR', 'energy sector'],
  ['XLV', 'Health Care Select Sector SPDR', 'healthcare sector'],
  ['SMH', 'VanEck Semiconductor ETF', 'semiconductor etf', 'vaneck semiconductor'],
  ['SOXX', 'iShares Semiconductor ETF', 'ishares semiconductor'],
  ['ARKK', 'ARK Innovation ETF', 'ark innovation'],
  ['GLD', 'SPDR Gold Shares', 'gold etf', 'spdr gold'],
  ['SLV', 'iShares Silver Trust', 'silver etf'],
  ['TLT', 'iShares 20+ Year Treasury Bond ETF', 'treasury bond etf'],
  ['TQQQ', 'ProShares UltraPro QQQ', 'triple leveraged qqq'],
  ['SQQQ', 'ProShares UltraPro Short QQQ', 'short qqq'],
  ['SOXL', 'Direxion Daily Semiconductor Bull 3X', 'semiconductor bull 3x']
]

export const stockDirectory: readonly StockEntry[] = directory.map(([symbol, name, ...aliases]) => ({
  symbol, name, aliases
}))

const bySymbol = new Map<string, StockEntry>(stockDirectory.map(entry => [entry.symbol, entry]))

export function hasCryptoTerm(text: string) {
  return cryptoPattern.test(text)
}

export function normalizeTicker(raw: string): string | undefined {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, ' ')
  if (!cleaned || hasCryptoTerm(cleaned)) return undefined
  if (/^(BRK|BF)[ -]B$/.test(cleaned)) return cleaned.replace(/[ -]/, '.')
  if (/^[A-Z][A-Z0-9.-]{0,11}$/.test(cleaned)) return cleaned
  return undefined
}

export function catalogEntries(): StockEntry[] {
  const extra: StockEntry[] = []
  for (const symbol of curated) {
    if (!bySymbol.has(symbol)) extra.push({ symbol, name: symbol })
  }
  return [...stockDirectory, ...extra]
}

export function lookupStockEntry(symbol: string): StockEntry | undefined {
  return bySymbol.get(normalizeTicker(symbol) ?? '')
}

export function searchStocks(rawQuery: string, limit = 8): StockEntry[] {
  const trimmed = rawQuery.trim()
  if (!trimmed || hasCryptoTerm(trimmed)) return []
  const upper = trimmed.toUpperCase()
  const tickerCandidate = normalizeTicker(trimmed)
  const lower = trimmed.toLowerCase().replaceAll('&', ' and ').replace(/[^a-z0-9. ]+/g, ' ').replace(/\s+/g, ' ').trim()
  const scored: { entry: StockEntry, score: number, rank: number }[] = []

  const entries = catalogEntries()
  for (let rank = 0; rank < entries.length; rank++) {
    const entry = entries[rank]
    const sym = entry.symbol
    const nameLower = entry.name.toLowerCase()
    const aliases = entry.aliases ?? []
    let score = 0
    if (sym === upper || sym === tickerCandidate) score = 100
    else if (sym.startsWith(upper)) score = 80 - sym.length
    else if (aliases.some(alias => alias === lower)) score = 75
    else if (nameLower === lower) score = 74
    else if (nameLower.startsWith(lower) || aliases.some(alias => alias.startsWith(lower))) score = 60
    else if (nameLower.split(/\s+/).some(word => word.startsWith(lower))) score = 50
    else if (lower.length >= 2 && (nameLower.includes(lower) || aliases.some(alias => alias.includes(lower)))) score = 35
    if (score > 0) scored.push({ entry, score, rank })
  }

  scored.sort((a, b) => b.score - a.score || a.rank - b.rank)
  const results = scored.slice(0, limit).map(item => item.entry)
  if (tickerCandidate && /^[A-Z][A-Z0-9.-]{0,5}$/.test(tickerCandidate) &&
      !results.some(item => item.symbol === tickerCandidate)) {
    const custom: StockEntry = { symbol: tickerCandidate, name: 'US stock or ETF' }
    if (results.length < limit) results.push(custom)
    else results[results.length - 1] = custom
  }
  return results
}

export interface StockQuote {
  symbol: string
  price: number
  previousClose: number | null
  day: string
}

function readQuote(data: any, symbol: string): StockQuote | undefined {
  const price = Number(data?.price)
  const prevRaw = data?.previous_close
  const previousClose = prevRaw != null && prevRaw !== '' && Number.isFinite(Number(prevRaw)) && Number(prevRaw) > 0
    ? Number(prevRaw) : null
  if (data?.symbol !== symbol || data?.currency !== 'USD' || !Number.isFinite(price) || price <= 0) return
  return { symbol, price, previousClose, day: /^\d{4}-\d{2}-\d{2}$/.test(data.trading_day) ? data.trading_day : '' }
}

export async function fetchStockQuote(rawSymbol: string, signal?: AbortSignal) {
  const symbol = normalizeTicker(rawSymbol)
  if (!symbol) throw Error('Enter a valid US stock or ETF ticker.')
  const response = await fetch('https://fintable.io/api/v2/prices/' + encodeURIComponent(symbol), {
    signal, redirect: 'error', referrerPolicy: 'no-referrer'
  })
  if (!response.ok) throw Error(`US stock quote unavailable for ${symbol}. Check the ticker and try again.`)
  const quote = readQuote((await response.json())?.data, symbol)
  if (!quote) throw Error(`${symbol} is not a supported USD stock or ETF.`)
  return quote
}

export async function fetchStockQuotes(symbols: readonly string[], signal?: AbortSignal) {
  const response = await fetch('https://fintable.io/api/v2/prices?symbols=' + symbols.join(','), {
    signal, redirect: 'error', referrerPolicy: 'no-referrer'
  })
  if (!response.ok) throw Error('US stock quotes unavailable.')
  const rows = (await response.json())?.data
  if (!Array.isArray(rows)) throw Error('Unexpected stock quote response.')
  const quotes = new Map<string, StockQuote>()
  for (const symbol of symbols) {
    const quote = readQuote(rows.find(row => row?.symbol === symbol), symbol)
    if (quote) quotes.set(symbol, quote)
  }
  return quotes
}
