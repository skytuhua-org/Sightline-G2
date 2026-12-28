import type { Choice } from './menu.ts'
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
  const change = Number(((close / previous - 1) * 100).toFixed(2))
  return {
    close: '$' + close.toFixed(2),
    change: (change > 0 ? '+' : '') + change.toFixed(2) + '%',
    prices: bars.slice(-20).map(bar => bar.close)
  }
}

type Row = { symbol: string, quote?: ReturnType<typeof dailyQuote> }

function sparkline(ctx: CanvasRenderingContext2D, prices: number[], x: number, y: number, color: string) {
  const low = Math.min(...prices)
  const range = Math.max(...prices) - low
  ctx.strokeStyle = color
  ctx.lineWidth = 3
  ctx.lineJoin = 'round'
  ctx.beginPath()
  prices.forEach((price, i) => {
    const offset = range ? (price - low) / range : .5
    ctx.lineTo(x + i * 132 / (prices.length - 1), y + 36 * (1 - offset))
  })
  ctx.stroke()
}

export function marketOverview(list: HTMLElement, show: (frame: HTMLCanvasElement) => void, open: (symbol: string) => void,
                               showRows: (choices: Choice[]) => void) {
  let request: AbortController | undefined
  let timer: number
  let index = 0
  let rows: Row[] = []
  let rendered = false
  let nextRefresh = 0

  function draw() {
    rendered = true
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
        sparkline(line.getContext('2d')!, quote.prices, 5, 5, loss ? '#d12f44' : '#0d8a5a')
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
    showRows(rows.map(({ symbol, quote }, i) => [
      symbol + '      ' + (quote ? quote.close + '      ' + quote.change : 'Unavailable'),
      () => { index = i; open(symbol) }
    ]))
  }

  function cancel() {
    const active = request
    request = undefined
    active?.abort()
    clearTimeout(timer)
  }

  function pause() {
    cancel()
  }

  function stop() {
    cancel()
    rendered = false
    list.replaceChildren()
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
    nextRefresh = Date.now() + 60000
    rows = results
    draw()
    timer = window.setTimeout(() => load(symbols), 60000)
  }

  return {
    stop,
    pause,
    start(holdings: Holding[]) {
      cancel()
      const symbols = overviewSymbols(holdings)
      index = Math.min(index, symbols.length - 1)
      const remaining = nextRefresh - Date.now()
      if (remaining > 0 && rows.length === symbols.length && rows.some(row => row.quote) &&
          rows.every((row, i) => row.symbol === symbols[i])) {
        if (!rendered) draw()
        timer = window.setTimeout(() => load(symbols), remaining)
        return
      }
      rows = []
      list.textContent = 'Loading prices…'
      show(message('Market overview', 'Loading prices…'))
      void load(symbols)
    },
    nextQuote(direction: 1 | -1) {
      if (rows.length < 2) return
      index = (index + direction + rows.length) % rows.length
      open(rows[index].symbol)
    },
    gesture(action: 1 | -1 | 'tap') {
      if (!rows.length) return
      if (action === 'tap') return open(rows[index].symbol)
      index = (index + action + rows.length) % rows.length
      draw()
    }
  }
}
