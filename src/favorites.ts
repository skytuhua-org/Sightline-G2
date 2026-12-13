import type { Provider } from './market.ts'
import { markets } from './market.ts'
import stocks from '../ibkr-symbols.json' with { type: 'json' }

export interface Favorite {
  readonly provider: Provider
  readonly symbol: string
}

type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>
const storageKey = 'sightline.favorites'

function normalize(value: unknown): Favorite | undefined {
  if (!value || typeof value !== 'object' || !('provider' in value) || !('symbol' in value)) return
  if (typeof value.symbol !== 'string') return
  const provider = value.provider
  const symbol = value.symbol.trim().toUpperCase()
  if (provider === 'stock' && /^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol)) return { provider, symbol }
  if (provider === 'kraken' && markets.includes(symbol)) return { provider, symbol }
  if (provider === 'ibkr' && stocks.includes(symbol)) return { provider, symbol }
}

function key(item: Favorite) {
  return item.provider + ':' + item.symbol.trim().toUpperCase()
}

function load(storage?: StorageAccess) {
  const favorites = new Map<string, Favorite>()
  try {
    const saved: unknown = JSON.parse((storage ?? localStorage).getItem(storageKey) ?? '[]')
    if (Array.isArray(saved)) {
      for (const value of saved) {
        const item = normalize(value)
        if (item) favorites.set(key(item), item)
      }
    }
  } catch {
    // Storage may be blocked in a WebView or contain invalid JSON.
  }
  return [...favorites.values()]
}

function button(text: string, label: string, action: () => void) {
  const control = document.createElement('button')
  control.type = 'button'
  control.textContent = text
  control.setAttribute('aria-label', label)
  control.onclick = action
  return control
}

export function createFavorites(storage?: StorageAccess) {
  const items = load(storage)
  let changed: (() => void) | undefined
  let updateSelection: (() => void) | undefined
  let persistent = true

  function indexOf(item: Favorite) {
    return items.findIndex(entry => key(entry) === key(item))
  }

  function has(item: Favorite) {
    return indexOf(item) !== -1
  }

  function save() {
    try {
      const target = storage ?? localStorage
      target.setItem(storageKey, JSON.stringify(items))
      persistent = true
    } catch {
      persistent = false
    }
    changed?.()
  }

  function toggle(value: Favorite) {
    const item = normalize(value)
    if (!item) return false
    const index = indexOf(item)
    if (index === -1) items.push(item)
    else items.splice(index, 1)
    save()
    return index === -1
  }

  function move(item: Favorite, direction: -1 | 1) {
    const index = indexOf(item)
    const target = index + direction
    if (index < 0 || target < 0 || target >= items.length) return
    const [moved] = items.splice(index, 1)
    items.splice(target, 0, moved)
    save()
  }

  function next(current: Favorite, direction: -1 | 1): Favorite | undefined {
    if (!items.length) return
    const index = indexOf(current)
    if (index === -1) return direction === 1 ? items[0] : items.at(-1)
    return items[(index + direction + items.length) % items.length]
  }

  function mount(root: HTMLElement, getCurrent: () => Favorite | undefined,
                 onSelect: (item: Favorite) => void, onChange?: () => void) {
    root.classList.add('favorites')
    const title = document.createElement('h2')
    title.textContent = 'Favorites'
    const star = button('', 'Favorite', () => {
      const current = getCurrent()
      if (current) toggle(current)
    })
    title.append(star)
    const list = document.createElement('ol')
    list.setAttribute('aria-label', 'Favorite markets')
    const hint = document.createElement('p')
    hint.textContent = 'Star a market to find it here and swipe to it on G2.'
    const status = document.createElement('p')
    status.setAttribute('role', 'status')
    root.replaceChildren(title, list, hint, status)

    updateSelection = () => {
      const current = normalize(getCurrent())
      star.hidden = !current
      if (current) {
        const saved = has(current)
        star.textContent = (saved ? '★ ' : '☆ ') + current.symbol
        star.setAttribute('aria-label', 'Favorite ' + current.symbol)
        star.setAttribute('aria-pressed', String(saved))
      }
      const active = current ? indexOf(current) : -1
      list.querySelectorAll('li > button:first-child').forEach((control, index) => {
        control.setAttribute('aria-current', String(index === active))
      })
    }

    function focusRow(index: number, action: string) {
      const row = list.children[index]
      const control = row?.querySelector<HTMLButtonElement>(action + ':enabled')
      const target = control ?? row?.querySelector('button') ?? star
      target.focus()
    }

    function row(item: Favorite, index: number) {
      const source = { stock: 'US stock', kraken: 'Crypto', ibkr: 'IBKR' }[item.provider]
      const label = item.symbol + ' ' + source
      const entry = document.createElement('li')
      const open = button(item.symbol, 'Open ' + label, () => onSelect(item))
      const detail = document.createElement('small')
      detail.textContent = source
      open.append(detail)
      const up = button('↑', 'Move ' + label + ' up', () => {
        move(item, -1)
        focusRow(index - 1, '.favorite-up')
      })
      const down = button('↓', 'Move ' + label + ' down', () => {
        move(item, 1)
        focusRow(index + 1, '.favorite-down')
      })
      up.className = 'favorite-up'
      down.className = 'favorite-down'
      up.disabled = index === 0
      down.disabled = index === items.length - 1
      const remove = button('Remove', 'Remove ' + label, () => {
        toggle(item)
        focusRow(Math.min(index, items.length - 1), '.favorite-remove')
      })
      remove.className = 'favorite-remove'
      entry.append(open, up, down, remove)
      return entry
    }

    function refresh() {
      list.replaceChildren(...items.map(row))
      hint.hidden = !!items.length
      status.textContent = persistent ? '' : 'Changes are available for this session only.'
      updateSelection?.()
    }

    changed = () => {
      refresh()
      onChange?.()
    }
    refresh()
  }

  return {
    has, toggle, move, next, mount,
    render: () => updateSelection?.(),
    get items() { return items.slice() }
  }
}
