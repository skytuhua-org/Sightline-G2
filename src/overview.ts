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

function overviewFrame(rows: Row[], index: number) {
  const ctx = canvas().getContext('2d')!
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 576, 288)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 21px sans-serif'
  ctx.fillText('Market overview', 10, 26)
  ctx.textAlign = 'right'
  ctx.fillText('Daily change', 566, 26)
  const height = rows.length === 2 ? 100 : 62
  rows.forEach(({ symbol, quote }, i) => {
    const top = 37 + i * height
    const y = top + height / 2
    if (i === index) {
      ctx.fillStyle = 'white'
      ctx.fillRect(1, top, 574, height - 3)
    }
    const ink = i === index ? 'black' : 'white'
    ctx.fillStyle = ink
    ctx.font = 'bold 25px sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText(symbol, 10, y + 7, 112)
    ctx.textAlign = 'right'
    if (quote) {
      sparkline(ctx, quote.prices, 134, y - 19, ink)
      ctx.fillText(quote.close, 425, y + 7, 146)
    }
    ctx.fillText(quote?.change ?? 'Unavailable', 566, y + 7, 130)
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
        sparkline(line.getContext('2d')!, quote.prices, 5, 5, loss ? '#b92a40' : '#2257d5')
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
