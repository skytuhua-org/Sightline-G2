import { searchStocks, type StockEntry } from './stocks.ts'

export function bindStockAutocomplete(
  input: HTMLInputElement,
  container: HTMLElement,
  onPick: (entry: StockEntry) => void
) {
  let currentEntries: StockEntry[] = []

  function hide() {
    container.hidden = true
    container.replaceChildren()
    currentEntries = []
  }

  function update() {
    const query = input.value.trim()
    if (!query) return hide()
    const matches = searchStocks(query, 6)
    if (!matches.length || (matches.length === 1 && matches[0].symbol === query.toUpperCase() && document.activeElement !== input)) {
      return hide()
    }
    currentEntries = matches
    container.replaceChildren(...matches.map(entry => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'suggestion-item'
      const sym = document.createElement('strong')
      sym.textContent = entry.symbol
      const name = document.createElement('span')
      name.textContent = entry.name
      btn.append(sym, name)
      btn.onmousedown = event => event.preventDefault()
      btn.onclick = () => {
        hide()
        onPick(entry)
      }
      return btn
    }))
    container.hidden = false
  }

  input.addEventListener('input', update)
  input.addEventListener('focus', update)
  input.addEventListener('blur', () => {
    window.setTimeout(hide, 120)
  })
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !container.hidden) {
      event.stopPropagation()
      hide()
    }
  })

  return {
    hide,
    firstMatch: () => currentEntries[0]
  }
}
