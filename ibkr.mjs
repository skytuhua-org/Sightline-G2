import https from 'node:https'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'

import symbols from './ibkr-symbols.json' with { type: 'json' }

export const ibkrSymbols = Object.freeze(symbols)

// IBKR periods use "m" for months and "min" for minutes.
const intervals = new Map([
  [1,    { bar: '1min', period: '2d' }],
  [5,    { bar: '5min', period: '5d' }],
  [15,   { bar: '15min', period: '1w' }],
  [60,   { bar: '1h', period: '1m' }],
  [240,  { bar: '4h', period: '3m' }],
  [1440, { bar: '1d', period: '6m' }]
])

const login = 'Sign in to the local IBKR Client Portal Gateway and check the brokerage session.'
const permissions = 'Check IBKR market data permissions and the Market Data API agreement.'
const busy = 'IBKR request limit reached. Wait a minute and retry.'
const unavailable = 'Check that the IBKR Client Portal Gateway is running on localhost:5000.'
const invalid = 'Invalid IBKR market data response.'
const requests = []
const accountRequests = []
const contracts = new Map()
const pending = new Map()

function checkRate(requests) {
  const now = performance.now()
  while (requests[0] <= now - 60000) requests.shift()
  if (requests.length >= 45 || requests.at(-5) > now - 1000) throw Error(busy)
  requests.push(now)
}

async function gateway(path, params, signal) {
  const portfolio = path.startsWith('portfolio/') || path === 'iserver/account/pnl/partitioned'
  checkRate(portfolio ? accountRequests : requests)
  let status, body
  try {
    const request = https.get({
      hostname: '127.0.0.1', port: 5000, servername: 'localhost',
      headers: { Host: 'localhost:5000', Accept: 'application/json' },
      path: '/v1/api/' + path + (params ? '?' + new URLSearchParams(params) : ''),
      agent: false, rejectUnauthorized: true, signal
    })
    // A socket can also fail after the response starts. The response stream
    // reports that failure to the iterator below.
    request.on('error', () => {})
    const [response] = await once(request, 'response')
    status = response.statusCode
    const chunks = []
    let bytes = 0
    for await (const chunk of response) {
      bytes += chunk.length
      if (bytes > (portfolio ? 4 * 1024 * 1024 : 512 * 1024)) throw Error()
      chunks.push(chunk)
    }
    body = Buffer.concat(chunks).toString('utf8')
  } catch (error) {
    if (signal.aborted) throw Error('IBKR Gateway timed out. Check the local connection.')
    if (/CERT|TLS|SSL|ISSUER|LEAF/.test(error.code)) {
      throw Error('Check the IBKR Gateway TLS certificate and Node trust for localhost.')
    }
    throw Error(unavailable)
  }

  if (status === 429) throw Error(busy)
  if (status === 401 || (status >= 300 && status < 400)) throw Error(login)
  if (/^\s*</.test(body) && status === 200) throw Error(login)
  let payload
  try { payload = JSON.parse(body) } catch { /* Handle non-JSON errors by status below. */ }
  if (status !== 200 || payload?.error || payload?.authenticated === false) {
    const reason = [payload?.error, payload?.message, body].find(value => typeof value === 'string' && value)
    if (/subscri|permission|entitle|market data api|acknowledg/i.test(reason)) throw Error(permissions)
    if (payload?.authenticated === false || /auth|login|sign in|session/i.test(reason)) {
      throw Error(login)
    }
    if (status === 403) throw Error('Check IBKR Gateway sign-in and market data permissions.')
    if (/too many requests|pacing/i.test(reason)) throw Error(busy)
    if (path === 'iserver/marketdata/history' && /no (historical )?data|query returned no data/i.test(reason)) {
      return { data: [] }
    }
    throw Error('IBKR request failed. Check the Gateway session and market data access.')
  }
  const list = path === 'portfolio/accounts' || path.includes('/positions/')
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) !== list) throw Error(invalid)
  return payload
}

async function resolveContract(symbol, signal) {
  if (contracts.has(symbol)) return contracts.get(symbol)
  const listings = await gateway('trsrv/stocks', { symbols: symbol }, signal)
  const ids = new Set()
  if (!Array.isArray(listings[symbol])) throw Error(invalid)
  for (const listing of listings[symbol]) {
    if (listing?.assetClass !== 'STK' || !Array.isArray(listing.contracts)) continue
    for (const contract of listing.contracts) {
      if (contract?.isUS === true && Number.isSafeInteger(contract.conid) && contract.conid > 0) {
        ids.add(contract.conid)
      }
    }
  }
  if (ids.size !== 1) throw Error('IBKR could not identify a unique US stock or ETF.')
  const [id] = ids
  contracts.set(symbol, id)
  return id
}

function parseHistory(payload, symbol, minutes) {
  const availability = payload.mdAvailability?.[0]
  if (availability === 'N' || availability === 'O') throw Error(permissions)
  if ((payload.symbol != null && payload.symbol !== symbol) ||
      (payload.barLength != null && payload.barLength !== minutes * 60) ||
      !Array.isArray(payload.data)) throw Error(invalid)

  const byTime = new Map()
  const now = Math.floor(Date.now() / 1000)
  for (const row of payload.data) {
    const { t, o: open, h: high, l: low, c: close } = row ?? {}
    if (!Number.isSafeInteger(t)) throw Error(invalid)
    const time = t >= 1e12 ? Math.floor(t / 1000) : t
    if (time <= 0 || time > now + 90 ||
        ![open, high, low, close].every(Number.isFinite) ||
        low <= 0 || low > Math.min(open, close) || high < Math.max(open, close)) {
      throw Error(invalid)
    }
    const bar = { time, open, high, low, close }
    if (Number.isFinite(row.v) && row.v >= 0) bar.volume = row.v
    byTime.set(time, bar)
  }
  const bars = [...byTime.values()].sort((a, b) => a.time - b.time).slice(-48)
  let delayed = null
  if (availability === 'D' || availability === 'Y') delayed = true
  if (availability === 'R' || availability === 'Z') delayed = false
  return { bars, delayed, frozen: availability === 'Z' || availability === 'Y' }
}

async function loadHistory(symbol, minutes, contractId) {
  const signal = AbortSignal.timeout(8000)
  const conid = contractId ?? await resolveContract(symbol, signal)
  const params = { conid, exchange: 'SMART', ...intervals.get(minutes), outsideRth: false, source: 'Last' }
  const payload = await gateway('iserver/marketdata/history', params, signal)
  const result = parseHistory(payload, symbol, minutes)
  // If a closure consumes the short window, step back to the last weekday
  // at or before its start. Preserve gaps between sessions.
  if (result.bars.length < 2 && minutes <= 5) {
    const end = new Date()
    end.setUTCDate(end.getUTCDate() - parseInt(params.period, 10))
    while ([0, 6].includes(end.getUTCDay())) end.setUTCDate(end.getUTCDate() - 1)
    params.startTime = end.toISOString().slice(0, 10).replaceAll('-', '') + '-21:00:00'
    const previous = await gateway('iserver/marketdata/history', params, signal)
    const prior = parseHistory(previous, symbol, minutes)
    const firstTime = result.bars[0]?.time ?? Infinity
    result.bars = prior.bars.filter(bar => bar.time < firstTime).concat(result.bars).slice(-48)
    if (firstTime === Infinity) {
      result.delayed = prior.delayed
      result.frozen = prior.frozen
    }
  }
  if (result.bars.length < 2) throw Error('No IBKR bars available. Check market hours and data permissions.')
  return result
}

export async function ibkrHistory(symbol, minutes, contractId) {
  if (contractId === undefined && !ibkrSymbols.includes(symbol)) throw Error('Unsupported IBKR symbol.')
  if (!intervals.has(minutes)) throw Error('Unsupported IBKR interval.')
  const key = (contractId ?? symbol) + ':' + minutes
  if (pending.has(key)) return pending.get(key)
  if (pending.size >= 4) throw Error(busy)
  const task = loadHistory(symbol, minutes, contractId).finally(() => pending.delete(key))
  pending.set(key, task)
  return task
}

const accountKeys = new Map()
const snapshots = new Map()
const reading = new Map()

// IBKR paces these two session-wide endpoints at one call per five seconds.
// Share in-flight requests (including the initial empty P&L response) across accounts.
function paced(path) {
  let expires = 0
  let result
  return () => {
    if (performance.now() >= expires) {
      expires = performance.now() + 5100
      result = gateway(path, null, AbortSignal.timeout(8000))
    }
    return result
  }
}

const accountsForSession = paced('portfolio/accounts')
const currentPnl = paced('iserver/account/pnl/partitioned')

async function readPnl(signal) {
  const first = await currentPnl()
  if (!first.upnl || Object.keys(first.upnl).length) return first
  await pause(5100, undefined, { signal })
  return currentPnl()
}

function number(value) {
  return Number.isFinite(value) && Math.abs(value) < 1e100 ? value : null
}

function amount(entry) {
  return entry?.isNull ? null : number(entry?.amount)
}

function position(row, accountId) {
  if (!row || (row.acctId && row.acctId !== accountId)) throw Error(invalid)
  const symbol = String(row.ticker || row.contractDesc || '').trim().slice(0, 48)
  if (!symbol || number(row.position) === null) throw Error(invalid)
  const stock = row.assetClass === 'STK' && Number.isSafeInteger(row.conid) && row.conid > 0
  const unitStock = stock && [0, 1].includes(Number(row.multiplier ?? 1))
  return {
    symbol, name: String(row.contractDesc || symbol).slice(0, 64),
    assetClass: row.assetClass ?? '',
    currency: row.currency, exchange: row.listingExchange,
    contractId: stock ? row.conid : null,
    quantity: row.position, price: number(row.mktPrice), value: number(row.mktValue),
    average: number(row.avgPrice) ?? (unitStock ? number(row.avgCost) : null),
    unrealized: number(row.unrealizedPnl), realized: number(row.realizedPnl)
  }
}

async function loadPortfolio(key) {
  const signal = AbortSignal.timeout(18000)
  const read = path => gateway(path, null, signal)
  const accounts = await accountsForSession()
  if (!accounts.length) throw Error('No IBKR accounts available. Check Gateway sign-in.')
  const choices = accounts.map(account => {
    const id = account.accountId || account.id
    if (typeof id !== 'string' || !/^[A-Za-z0-9._-]+$/.test(id) || id.startsWith('.')) throw Error(invalid)
    if (!accountKeys.has(id)) accountKeys.set(id, randomUUID())
    return { key: accountKeys.get(id), label: '••••' + id.slice(-4) }
  })
  const index = key ? choices.findIndex(choice => choice.key === key) : 0
  if (index < 0) throw Error('Account unavailable. Reload Sightline to refresh accounts.')
  const account = accounts[index]
  const id = account.accountId || account.id
  const base = 'portfolio/' + id + '/'
  // A missing P&L row (common for a secondary account) must never be
  // replaced with another account's totals or a zero.
  // An immediate account switch can follow a full five-request burst.
  const lastBurst = accountRequests.at(-3)
  if (lastBurst !== undefined && performance.now() - lastBurst < 1000) {
    await pause(1050, undefined, { signal })
  }
  const [summary, ledger, pnl, first] = await Promise.all([
    read(base + 'summary'), read(base + 'ledger').catch(() => null),
    readPnl(signal).catch(() => null), read(base + 'positions/0')
  ])
  if (summary.accountcode?.value && summary.accountcode.value !== id) throw Error(invalid)
  const balances = ledger?.BASE
  if (balances?.acctcode && balances.acctcode !== id) throw Error(invalid)
  const profit = pnl?.upnl?.[id + '.Core']
  const holdings = []
  let rows = first
  for (let page = 1; ; page++) {
    holdings.push(...rows.map(row => position(row, id)))
    if (rows.length < 100) break
    // Leave room in the gateway's pacing window for the next 100 positions.
    await pause(1050, undefined, { signal })
    rows = await read(base + 'positions/' + page)
  }
  const result = {
    accounts: choices, selected: choices[index].key, currency: account.currency,
    asOf: Date.now(), holdings,
    net: amount(summary.netliquidation) ?? number(profit?.nl),
    daily: number(profit?.dpl),
    unrealized: number(profit?.upl) ?? number(balances?.unrealizedpnl),
    realized: number(balances?.realizedpnl),
    cash: amount(summary.totalcashvalue) ?? number(balances?.cashbalance),
    buyingPower: amount(summary.buyingpower),
    available: amount(summary.availablefunds),
    excess: amount(summary.excessliquidity) ?? number(profit?.el),
    margin: amount(summary.maintmarginreq)
  }
  return result
}

export async function ibkrPortfolio(key = '') {
  const cached = snapshots.get(key)
  if (cached && Date.now() - cached.asOf < 15000) return cached
  if (reading.has(key)) return reading.get(key)
  const request = loadPortfolio(key).then(result => {
    snapshots.set(result.selected, result)
    if (!key) snapshots.set('', result)
    return result
  }).finally(() => reading.delete(key))
  reading.set(key, request)
  return request
}
