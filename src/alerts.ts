import { enabled, latestPrice } from './live.ts'
import { stockHistory, type Candle } from './market.ts'
import { alertsKey, load, save as store } from './storage.ts'

interface Instrument {
  provider: 'stock'
  symbol: string
}

interface Target extends Instrument {
  direction: 'above' | 'below'
  target: number
  created: number
}

export type PriceAlert = Omit<Target, 'created'> & { price: number }

const limit = 5
const minute = 60_000

function supported(symbol: unknown): symbol is string {
  return typeof symbol === 'string' && /^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol)
}

function key(item: Instrument) {
  return item.provider + ':' + item.symbol
}

function duplicate(items: Target[], item: Target) {
  return items.some(other => key(other) === key(item) &&
    other.direction === item.direction && other.target === item.target)
}

function restore() {
  const saved = JSON.parse(load(alertsKey) ?? '[]')
  const items: Target[] = []
  if (!Array.isArray(saved)) return items
  for (const item of saved) {
    if (item && item.provider === 'stock' && supported(item.symbol) &&
        (item.direction === 'above' || item.direction === 'below') &&
        Number.isFinite(item.target) && item.target > 0 &&
        Number.isSafeInteger(item.created) && item.created > 0 && item.created <= Date.now() &&
        !duplicate(items, item)) items.push(item)
    if (items.length === limit) break
  }
  return items
}

export function mountAlerts(root: HTMLElement, notify: (alert: PriceAlert) => void | Promise<void>) {
  root.innerHTML = `
    <div class="price-alerts">
      <h2>Price alerts <span></span></h2>
      <p>Checks every minute while Sightline is open and visible. Each alert fires once. Public prices can be up to an hour old. Live Finnhub prices (Portfolio) are used when connected.</p>
      <form>
        <strong></strong>
        <label>Alert when<select>
          <option value="above">At or above</option>
          <option value="below">At or below</option>
        </select></label>
        <label>Price (USD)<input inputmode="decimal" placeholder="0.00" required></label>
        <button class="primary">Add alert</button>
      </form>
      <ul></ul>
    </div>
    <p role="status"></p>`
  const form = root.querySelector('form')!
  const input = form.querySelector('input')!
  const direction = form.querySelector('select')!
  const status = root.querySelector('p[role=status]')!
  const list = root.querySelector('ul')!
  const summary = root.querySelector('span')!
  let current: Instrument | undefined
  let targets: Target[] = []
  let timer: number | undefined
  let request: AbortController | undefined
  const unavailable = new Set<string>()

  function setSymbol(symbol: string) {
    if (current?.symbol === symbol) return
    current = supported(symbol) ? { provider: 'stock', symbol } : undefined
    form.hidden = !current
    form.querySelector('strong')!.textContent = current?.symbol ?? ''
    input.value = ''
  }

  function render() {
    summary.textContent = targets.length ? `(${targets.length}/${limit})` : ''
    list.replaceChildren(...targets.map(item => {
      const row = document.createElement('li')
      const label = document.createElement('div')
      label.textContent = item.symbol + (item.direction === 'above' ? ' ≥ $' : ' ≤ $') + item.target
      if (unavailable.has(key(item))) {
        const note = document.createElement('p')
        note.textContent = 'Waiting for a live price (market may be closed or delayed)'
        label.append(note)
      }
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = 'Remove'
      remove.setAttribute('aria-label', 'Remove ' + label.textContent)
      remove.onclick = () => {
        if (save(targets.filter(other => other !== item))) status.textContent = 'Alert removed.'
      }
      row.append(label, remove)
      return row
    }))
  }

  function save(next: Target[]) {
    let stored = true
    store(alertsKey, JSON.stringify(next), ok => {
      if (ok) return
      stored = false
      status.textContent = 'Could not save alerts. Check phone storage and try again.'
    })
    if (!stored) return false
    const wasEmpty = !targets.length
    targets = next
    render()
    if (wasEmpty || !targets.length) restart()
    return true
  }

  form.onsubmit = event => {
    event.preventDefault()
    if (!current) return
    const value = input.value.trim().replace(',', '.')
    const target = Number(value)
    if (!/^\d*\.?\d+$/.test(value) || !Number.isFinite(target) || target <= 0) {
      status.textContent = 'Enter a USD price greater than zero.'
      return
    }
    const item: Target = {
      ...current, target, created: Date.now(),
      direction: direction.value === 'above' ? 'above' : 'below'
    }
    if (duplicate(targets, item)) {
      status.textContent = 'This alert is already active.'
    } else if (targets.length >= limit) {
      status.textContent = 'Remove an alert before adding another.'
    } else if (save([...targets, item])) {
      input.value = ''
      status.textContent = 'Alert saved on this phone.'
    }
  }

  async function fire(alert: PriceAlert) {
    const message = alert.symbol + ' reached $' + alert.price
    status.textContent = message
    try {
      await notify(alert)
    } catch {
      if (status.textContent === message) status.textContent += ' · G2 notification failed.'
    }
  }

  async function check(instrument: Instrument, snapshot: Target[], signal: AbortSignal) {
    const { provider, symbol } = instrument
    const id = key(instrument)
    const bars: Pick<Candle, 'time' | 'high' | 'low' | 'close'>[] = []
    const live = enabled() ? await latestPrice(symbol, signal).catch(() => undefined) : undefined
    if (live) bars.push({ time: live.time / 1000 as Candle['time'], high: live.last, low: live.last, close: live.last })
    try {
      // Only today can trigger an alert, so do not search back through closed days.
      const recent = (await stockHistory(symbol, 1, signal, 1)).bars
      const age = Date.now() - recent.at(-1)!.time * 1000
      if (age < 0 || age > 150_000) throw Error('Stale price')
      bars.unshift(...recent)
    } catch {
      if (!live) {
        if (request?.signal === signal && targets.some(item => key(item) === id)) unavailable.add(id)
        return
      }
    }
    if (signal.aborted || document.hidden) return
    unavailable.delete(id)
    for (const item of snapshot) {
      if (signal.aborted || document.hidden) return
      if (key(item) !== id || !targets.includes(item)) continue
      let hit: number | undefined
      for (const bar of bars) {
        const start = bar.time * 1000
        if (start + minute <= item.created) continue
        // Only use high/low for bars that started after the alert was created.
        const value = start >= item.created
          ? (item.direction === 'above' ? bar.high : bar.low)
          : bar.close
        if (item.direction === 'above' ? value >= item.target : value <= item.target) {
          hit = value
          break
        }
      }
      if (hit === undefined) continue
      // Persist consumption before calling out, even if the glasses disconnect.
      if (!save(targets.filter(other => other !== item))) return
      void fire({ provider, symbol, direction: item.direction, target: item.target, price: hit })
    }
  }

  async function poll() {
    if (document.hidden || !targets.length) return
    const controller = new AbortController()
    request = controller
    const timeout = window.setTimeout(() => controller.abort(), 12_000)
    const snapshot = targets
    const unique = new Map(snapshot.map(item => [key(item), item]))
    unavailable.clear()
    await Promise.all([...unique.values()].map(item => check(item, snapshot, controller.signal)))
    window.clearTimeout(timeout)
    if (request !== controller) return
    request = undefined
    render()
    timer = window.setTimeout(poll, minute)
  }

  function stop() {
    window.clearTimeout(timer)
    request?.abort()
    request = undefined
    unavailable.clear()
  }

  function restart() {
    stop()
    void poll()
  }

  try {
    targets = restore()
  } catch {
    status.textContent = 'Could not load saved alerts.'
  }
  form.hidden = true
  render()
  document.addEventListener('visibilitychange', restart)
  void poll()

  return {
    setSymbol,
    destroy() {
      document.removeEventListener('visibilitychange', restart)
      stop()
      root.replaceChildren()
    }
  }
}
