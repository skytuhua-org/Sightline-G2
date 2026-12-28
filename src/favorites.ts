import stocks from '../ibkr-symbols.json' with { type: 'json' }
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { bindStockAutocomplete } from './autocomplete.ts'
import { findMarket, typedSymbol } from './search.ts'
import { fetchStockQuote, lookupStockEntry, normalizeTicker } from './stocks.ts'
import { favoritesKey, load as loadSaved, save as store } from './storage.ts'
import { startVoiceCapture, voiceEnabled, type VoiceCaptureSession } from './voice.ts'

export interface Favorite {
  readonly provider: 'stock'
  readonly symbol: string
}

export interface FavoritesVoiceHooks {
  getBridge: () => EvenAppBridge | undefined
  onNeedVoiceKey: () => void
  onAdded?: (symbol: string) => void
}

function normalize(value: unknown): Favorite | undefined {
  if (!value || typeof value !== 'object' || !('provider' in value) || !('symbol' in value)) return
  if (typeof value.symbol !== 'string') return
  const provider = value.provider
  const normalized = normalizeTicker(value.symbol)
  if (provider === 'stock' && normalized) return { provider, symbol: normalized }
  // Migrate saved US tickers from earlier paired versions.
  const upper = value.symbol.trim().toUpperCase()
  if (provider === 'ibkr' && stocks.includes(upper)) return { provider: 'stock', symbol: upper }
}

function key(item: Favorite) {
  return item.provider + ':' + item.symbol.trim().toUpperCase()
}

function load() {
  const favorites = new Map<string, Favorite>()
  try {
    const saved: unknown = JSON.parse(loadSaved(favoritesKey) ?? '[]')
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

export function createFavorites() {
  const items = load()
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
    persistent = true
    store(favoritesKey, JSON.stringify(items), ok => {
      if (ok) return
      persistent = false
      changed?.()
    })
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

  function add(rawSymbol: string) {
    const symbol = normalizeTicker(rawSymbol)
    if (!symbol) return false
    const item: Favorite = { provider: 'stock', symbol }
    if (has(item)) return false
    items.push(item)
    save()
    return true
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

  function mount(
    root: HTMLElement,
    star: HTMLElement,
    getCurrent: () => Favorite | undefined,
    onSelect: (item: Favorite) => void,
    voiceHooks?: FavoritesVoiceHooks
  ) {
    root.classList.add('favorites')
    const title = document.createElement('h2')
    title.textContent = 'Favorites'
    star.onclick = () => {
      const current = getCurrent()
      if (current) toggle(current)
    }

    const searchWrap = document.createElement('div')
    searchWrap.className = 'favorites-search'
    const form = document.createElement('form')
    form.className = 'favorites-form'
    const input = document.createElement('input')
    input.type = 'search'
    input.id = 'favoriteQuery'
    input.placeholder = 'Search stock or ETF to add…'
    input.setAttribute('aria-label', 'Add stock or ETF to favorites')
    input.autocomplete = 'off'
    input.autocapitalize = 'characters'
    input.spellcheck = false
    input.maxLength = 128

    const addBtn = document.createElement('button')
    addBtn.type = 'submit'
    addBtn.className = 'primary'
    addBtn.textContent = 'Add'

    const voiceBtn = document.createElement('button')
    voiceBtn.type = 'button'
    voiceBtn.id = 'favoriteVoice'
    voiceBtn.className = 'voice-btn'
    voiceBtn.textContent = 'Voice'
    voiceBtn.setAttribute('aria-label', 'Add favorite by voice')

    form.append(input, addBtn, voiceBtn)
    const suggestions = document.createElement('div')
    suggestions.className = 'suggestions'
    suggestions.id = 'favoriteSuggestions'
    suggestions.hidden = true
    searchWrap.append(form, suggestions)

    const list = document.createElement('ol')
    list.setAttribute('aria-label', 'Favorite stocks')
    const hint = document.createElement('p')
    hint.textContent = 'Search or speak a US stock above, or star a chart to swipe through favorites on G2.'
    const status = document.createElement('p')
    status.id = 'favoriteStatus'
    status.setAttribute('role', 'status')
    root.replaceChildren(title, searchWrap, list, hint, status)

    let noticeMessage = ''
    function setNotice(msg: string) {
      noticeMessage = msg
      status.textContent = msg || (persistent ? '' : 'Changes are available for this session only.')
    }

    async function commitQuery(raw: string) {
      const matched = findMarket(raw)
      let symbol = matched ?? normalizeTicker(raw)
      if (!symbol) {
        setNotice('Enter one US stock or ETF, such as “Palantir” or “PLTR”.')
        return
      }
      if (!lookupStockEntry(symbol)) {
        setNotice(`Checking ${symbol}…`)
        try {
          const verified = await fetchStockQuote(symbol)
          symbol = verified.symbol
        } catch (error) {
          setNotice(error instanceof Error ? error.message : `Could not verify ${symbol}.`)
          return
        }
      }
      const created = add(symbol)
      input.value = ''
      autocomplete.hide()
      setNotice(created ? `Added ${symbol} to favorites.` : `${symbol} is already in favorites.`)
      voiceHooks?.onAdded?.(symbol)
    }

    const autocomplete = bindStockAutocomplete(input, suggestions, entry => {
      void commitQuery(entry.symbol)
    })

    form.onsubmit = event => {
      event.preventDefault()
      void commitQuery(typedSymbol(input.value, autocomplete.firstMatch()) ?? input.value)
    }

    let activeVoice: VoiceCaptureSession | undefined
    voiceBtn.onclick = async () => {
      if (activeVoice) {
        const pending = activeVoice
        activeVoice = undefined
        voiceBtn.disabled = true
        voiceBtn.textContent = 'Voice'
        setNotice('Recognizing…')
        try {
          const transcript = await pending.finish()
          await commitQuery(transcript)
        } catch (error) {
          const msg = error instanceof Error ? error.message : 'Check microphone access.'
          if (!/cancelled/i.test(msg)) setNotice(msg)
          else setNotice('')
        } finally {
          voiceBtn.disabled = false
        }
        return
      }
      if (!voiceEnabled()) {
        voiceHooks?.onNeedVoiceKey()
        return
      }
      try {
        setNotice('Listening… say a stock or ETF, then tap Done.')
        voiceBtn.disabled = true
        voiceBtn.textContent = 'Done'
        activeVoice = await startVoiceCapture({
          bridge: voiceHooks?.getBridge(),
          source: 'auto',
          onInterim: text => setNotice('Hearing: “' + text + '”'),
          onCancel: () => {
            activeVoice = undefined
            voiceBtn.textContent = 'Voice'
            setNotice('')
          },
          onAutoFinish: async promise => {
            activeVoice = undefined
            voiceBtn.textContent = 'Voice'
            try {
              const transcript = await promise
              await commitQuery(transcript)
            } catch (error) {
              const msg = error instanceof Error ? error.message : 'Voice input failed.'
              if (!/cancelled/i.test(msg)) setNotice(msg)
            }
          }
        })
      } catch (error) {
        activeVoice = undefined
        voiceBtn.textContent = 'Voice'
        const msg = error instanceof Error ? error.message : 'Check microphone access.'
        setNotice(/cancelled/i.test(msg) ? '' : msg)
      } finally {
        voiceBtn.disabled = false
      }
    }

    updateSelection = () => {
      const current = normalize(getCurrent())
      star.hidden = !current
      if (current) {
        const saved = has(current)
        star.setAttribute('aria-label', (saved ? 'Unfavorite ' : 'Favorite ') + current.symbol)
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
      const target = control ?? row?.querySelector('button') ?? input
      target.focus()
    }

    function row(item: Favorite, index: number) {
      const label = item.symbol
      const entry = document.createElement('li')
      const open = button('', 'Open ' + label, () => onSelect(item))
      const symStrong = document.createElement('strong')
      symStrong.textContent = item.symbol
      open.append(symStrong)
      const stockInfo = lookupStockEntry(item.symbol)
      if (stockInfo && stockInfo.name !== item.symbol) {
        const sub = document.createElement('span')
        sub.className = 'favorite-name'
        sub.textContent = stockInfo.name
        open.append(sub)
      }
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
        noticeMessage = ''
        focusRow(Math.min(index, items.length - 1), '.favorite-remove')
      })
      remove.className = 'favorite-remove'
      entry.append(open, up, down, remove)
      return entry
    }

    function refresh() {
      list.replaceChildren(...items.map(row))
      hint.hidden = !!items.length
      status.textContent = noticeMessage || (persistent ? '' : 'Changes are available for this session only.')
      updateSelection?.()
    }

    changed = refresh
    refresh()
  }

  return {
    has, toggle, add, move, next, mount,
    render: () => updateSelection?.(),
    get items() { return items.slice() }
  }
}
