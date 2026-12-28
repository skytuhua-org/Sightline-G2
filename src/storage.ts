import { waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { boundedTransport, oneAtATime } from './bridge.ts'

export const portfolioKey = 'sightline.portfolio.v1'
export const rememberKey = 'sightline.portfolio.remember'
export const favoritesKey = 'sightline.favorites'
export const alertsKey = 'sightline.alerts.v1'
export const chartKey = 'lastChart'

// Even does not promise to keep the WebView's localStorage after the app is closed, so the
// phone app's own storage holds the real copy and localStorage is the fallback.
let phone: EvenAppBridge | undefined
let loaded = new Map<string, string | null>()
// The phone app has no way to delete a key and answers '' for one it never had.
const cleared = 'null'
// Marks a value the phone app has not confirmed yet, so the newer WebView copy wins next time.
const unsent = '.unsent'

function inEvenApp() {
  return 'flutter_inappwebview' in globalThis
}

async function readAll() {
  const bridge = await waitForEvenAppBridge()
  const values = new Map<string, string | null>()
  const missing: string[] = []
  await Promise.all([portfolioKey, rememberKey, favoritesKey, alertsKey, chartKey].map(async key => {
    let local: string | null = null
    let newer = false
    try {
      local = localStorage.getItem(key)
      newer = localStorage.getItem(key + unsent) !== null
    } catch {}
    const saved = await bridge.getLocalStorage(key)
    if (typeof saved === 'string' && saved && !newer) values.set(key, saved === cleared ? null : saved)
    else {
      values.set(key, local)
      if (local !== null || newer) missing.push(key)
    }
  }))
  return { bridge, values, missing }
}

export async function openStorage() {
  for (let i = 0; i < 40 && !inEvenApp(); i++) await new Promise(resolve => setTimeout(resolve, 25))
  if (!inEvenApp()) return
  try {
    const { bridge, values, missing } = await boundedTransport(readAll(), 'Saved data', undefined, 3000)
    phone = bridge
    loaded = values
    for (const key of missing) void send(bridge, key, values.get(key)!)
  } catch {
    // The phone app stays unset, so this session cannot overwrite saved data it never read.
  }
}

async function send(bridge: EvenAppBridge, key: string, text: string | null) {
  const ok = await oneAtATime(() => boundedTransport(bridge.setLocalStorage(key, text ?? cleared), 'setLocalStorage'))
    .catch(() => false)
  if (ok && loaded.get(key) === text) {
    try { localStorage.removeItem(key + unsent) } catch {}
  }
  return ok
}

export function load(key: string) {
  return loaded.has(key) ? loaded.get(key)! : localStorage.getItem(key)
}

// Calls `failed` at once when nothing was stored, or later when only the phone app refused.
export function save(key: string, text: string | null, failed = () => {}) {
  let stored = true
  try {
    if (phone) localStorage.setItem(key + unsent, '1')
    if (text === null) localStorage.removeItem(key)
    else localStorage.setItem(key, text)
  } catch {
    stored = false
    // Never leave an older copy behind to reappear on the next launch.
    try { localStorage.removeItem(key) } catch {}
  }
  if (!phone) {
    if (!stored) failed()
    else if (inEvenApp()) queueMicrotask(failed)
    return
  }
  loaded.set(key, text)
  void send(phone, key, text).then(ok => {
    if (!ok && loaded.get(key) === text) failed()
  })
}
