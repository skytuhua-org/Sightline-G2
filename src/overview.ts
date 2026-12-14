import { heading, rowInk, surface, text, trace } from './hud.ts'
import { canvas, message } from './display.ts'
import { stockHistory, type Candle } from './market.ts'
import { chartSymbol, hasUSChart, type Holding } from './statement.ts'

export function overviewSymbols(holdings: Holding[]) {
  const symbols = new Set(['SPY', 'QQQ'])
  const ranked = holdings.filter(row => hasUSChart(row) && row.value !== null)
    .sort((a, b) => Math.abs(b.value!) - Math.abs(a.value!))
  for (const row of ranked) {
    symbols.add(chartSymbol(row.symbol))
    if (symbols.size === 4) break
  }
  return [...symbols]
}

export function dailyQuote(bars: Candle[]) {
  const close = bars.at(-1)!.close
  const previous = bars.at(-2)!.close
  const change = (close / previous - 1) * 100
  return {
    close: '$' + close.toFixed(2),
    change: (change > 0 ? '+' : '') + change.toFixed(2) + '%',
    prices: bars.slice(-20).map(bar => bar.close)
  }
}

type Row = { symbol: string, quote?: ReturnType<typeof dailyQuote> }

function overviewFrame(rows: Row[], index: number) {
  const ctx = surface()
  heading(ctx, 'Market overview', '20 sessions   /   Day %')
  const step = Math.floor(232 / rows.length)
  rows.forEach(({ symbol, quote }, i) => {
    const y = 48 + step * i + step / 2
    const ink = rowInk(ctx, y - 26, i === index)
    text(ctx, symbol, 18, y, 106, 25, ink)
    if (quote) {
      trace(ctx, quote.prices, 137, y - 17, 132, 34, ink)
      text(ctx, quote.close, 430, y, 146, 25, ink, 'right')
      text(ctx, quote.change, 557, y, 118, 24, ink, 'right')
    } else text(ctx, 'Unavailable', 557, y, 200, 22, ink, 'right')
  })
  return ctx.canvas
}

export function marketOverview(list: HTMLElement, show: (frame: HTMLCanvasElement) => void, open: (symbol: string) => void) {
  let request: AbortController | undefined
  let timer: number
  let index = 0
  let rows: Row[] = []

  function draw() {
    list.replaceChildren(...rows.map(({ symbol, quote }, i) => {
      const button = document.createElement('button')
      const name = document.createElement('strong')
      name.textContent = symbol
      const line = canvas(144, 46)
      line.setAttribute('aria-hidden', 'true')
      const value = document.createElement('div')
      if (quote) {
        const gain = quote.change.startsWith('+')
        const loss = quote.change.startsWith('-')
        trace(line.getContext('2d')!, quote.prices, 5, 5, 132, 36, loss ? '#d12f44' : '#0d8a5a')
        value.textContent = quote.close
        const change = document.createElement('span')
        change.className = gain ? 'gain' : loss ? 'loss' : ''
        change.textContent = quote.change
        value.append(change)
      } else value.textContent = 'Unavailable'
      button.append(name, line, value)
      button.onclick = () => { index = i; open(symbol) }
      return button
    }))
    show(overviewFrame(rows, index))
  }

  function stop() {
    request?.abort()
    clearTimeout(timer)
    list.replaceChildren()
    rows = []
  }

  async function load(symbols: string[]) {
    const controller = new AbortController()
    request = controller
    const timeout = window.setTimeout(() => controller.abort('timeout'), 12000)
    const results = await Promise.all(symbols.map(async symbol => {
      try {
        const { bars } = await stockHistory(symbol, 1440, controller.signal)
        return { symbol, quote: dailyQuote(bars) }
      } catch {
        return { symbol }
      }
    }))
    clearTimeout(timeout)
    if (request !== controller || (controller.signal.aborted && controller.signal.reason !== 'timeout')) return
    rows = results
    draw()
    timer = window.setTimeout(() => load(symbols), 60000)
  }

  return {
    stop,
    start(holdings: Holding[]) {
      stop()
      const symbols = overviewSymbols(holdings)
      index = Math.min(index, symbols.length - 1)
      list.textContent = 'Loading prices…'
      show(message('Market overview', 'Loading prices…'))
      void load(symbols)
    },
    gesture(action: 1 | -1 | 'tap') {
      if (!rows.length) return
      if (action === 'tap') return open(rows[index].symbol)
      index = (index + action + rows.length) % rows.length
      draw()
    }
  }
}
