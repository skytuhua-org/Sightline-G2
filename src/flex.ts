import type { Portfolio } from './statement.ts'

const base = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/'
const format = 'Choose a single-account Activity Flex Query in XML with Account Information, Equity Summary in Base and Open Positions (Summary).'

function xml(text: string) {
  if (text.length > 10 * 1024 * 1024 || /<!DOCTYPE/i.test(text)) throw Error(format)
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) throw Error(format)
  return doc
}

function date(raw: string | null) {
  const iso = raw?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso)) ||
      new Date(iso).toISOString().slice(0, 10) !== iso) throw Error('Set the Flex date format to YYYYMMDD.')
  return iso
}

function amount(row: Element, field: string) {
  const raw = row.getAttribute(field)?.trim()
  if (!raw) return null
  if (!Number.isFinite(Number(raw))) throw Error('Use numeric Flex values without thousands separators.')
  return Number(raw)
}

export function parseFlex(text: string, parseXml: (text: string) => Document = xml): Portfolio {
  return portfolioFromXml(parseXml(text))
}

function portfolioFromXml(doc: Document): Portfolio {
  const statements = doc.querySelectorAll('FlexStatement')
  if (statements.length !== 1) throw Error(format)
  const statement = statements[0]
  const ids = new Set(Array.from(doc.querySelectorAll('[accountId]'), row => row.getAttribute('accountId')).filter(Boolean))
  if (ids.size > 1 || statement.querySelectorAll('AccountInformation').length !== 1 ||
      statement.querySelectorAll('OpenPositions').length > 1) throw Error(format)
  const currency = statement.querySelector('AccountInformation')?.getAttribute('currency')
  const period = date(statement.getAttribute('toDate'))
  const summaries = statement.querySelectorAll('EquitySummaryByReportDateInBase')
  const positions = statement.querySelector('OpenPositions')
  if (!currency || !/^[A-Z]{3}$/.test(currency) || summaries.length !== 1) throw Error(format)
  const summary = summaries[0]
  const net = amount(summary, 'total')
  if (net === null || date(summary.getAttribute('reportDate')) !== period) throw Error(format)
  const holdings = Array.from(positions?.children ?? []).flatMap(row => {
    const symbol = row.getAttribute('symbol')?.trim()
    const unit = row.getAttribute('currency')
    const quantity = amount(row, 'position')
    if (row.tagName !== 'OpenPosition' || !symbol || !unit || quantity === null ||
        row.getAttribute('levelOfDetail') !== 'SUMMARY' || date(row.getAttribute('reportDate')) !== period) throw Error(format)
    if (quantity === 0) return []
    return [{
      symbol, name: row.getAttribute('description') || symbol, quantity, currency: unit,
      exchange: row.getAttribute('listingExchange') || '', assetClass: row.getAttribute('assetCategory') || '',
      price: amount(row, 'markPrice'), average: amount(row, 'costBasisPrice'),
      value: amount(row, 'positionValue'), unrealized: amount(row, 'fifoPnlUnrealized'), realized: null
    }]
  })
  return {
    period, currency, holdings, net,
    cash: amount(summary, 'cash'), daily: null, unrealized: null, realized: null,
    buyingPower: null, available: null, excess: null, margin: null
  }
}

function failure(code: string) {
  if (['1012', '1015'].includes(code)) return Error('Check your Flex token or generate a new one in IBKR.')
  if (code === '1014') return Error('Check your Activity Flex Query ID.')
  if (code === '1013') return Error('IBKR blocked this IP address under your token settings.')
  if (code === '1018') return Error('IBKR request limit reached. Wait a minute before retrying.')
  return Error('IBKR could not return the report. Check the query and retry.')
}

async function request(method: 'SendRequest' | 'GetStatement', signal: AbortSignal, token?: string, q?: string) {
  // Never follow a response-provided URL with a reporting token.
  const url = new URL(base + method)
  if (token && q) {
    url.searchParams.set('t', token)
    url.searchParams.set('q', q)
  }
  url.searchParams.set('v', '3')
  try {
    const result = await fetch(url, { signal, cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
    if (!result.ok) throw Error()
    return await result.text()
  } catch {
    signal.throwIfAborted()
    throw Error('Cannot reach IBKR Flex from this webview. Check the network or import a downloaded Flex XML file.')
  }
}

export async function syncFlex(
  token: string, query: string, signal: AbortSignal, parseXml: (text: string) => Document = xml
) {
  if (!/^[A-Za-z0-9]{1,16}$/.test(query) || !/^[A-Za-z0-9]{12,128}$/.test(token)) {
    throw Error('Enter your Flex Query ID and reporting token.')
  }
  // Check cross-origin access without transmitting a secret.
  const probe = parseXml(await request('SendRequest', signal))
  if (!probe.querySelector('ErrorCode')) throw Error('Unable to verify Flex access. Token was not sent.')
  await wait(1200, signal)
  const response = parseXml(await request('SendRequest', signal, token, query))
  const ref = response.querySelector('ReferenceCode')?.textContent?.trim()
  if (!ref || !/^[A-Za-z0-9]{1,64}$/.test(ref)) throw failure(response.querySelector('ErrorCode')?.textContent || '')
  for (let attempt = 0; attempt < 6; attempt++) {
    await wait(2000 + 1000 * attempt, signal)
    const text = await request('GetStatement', signal, token, ref)
    const doc = parseXml(text)
    const code = doc.querySelector('ErrorCode')?.textContent
    if (!code) return portfolioFromXml(doc)
    if (code !== '1019') throw failure(code)
  }
  throw Error('IBKR is still generating the report. Try again in a minute.')
}

function wait(ms: number, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
  })
}
