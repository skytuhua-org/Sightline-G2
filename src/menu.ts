import type { Portfolio } from './statement.ts'

export type Choice = [label: string, run: (() => void) | null, keepOpen?: boolean]
export type MenuRow = [label: string, value: string]
export interface Panel {
  label: string
  title: string
  rows: MenuRow[]
  wide?: boolean
  footer?: string
}
export interface MenuPage {
  panel: Panel
  items: string[]
}

function money(value: number, signed = false, compact = true) {
  // Reserve room for a sign and a currency prefix in the 148px value column.
  if (compact && Math.abs(value) >= 1e7) return value.toLocaleString('en-US', {
    notation: 'compact', maximumSignificantDigits: 4, signDisplay: signed ? 'exceptZero' : 'auto'
  })
  return value.toLocaleString('en-US', {
    maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2,
    signDisplay: signed ? 'exceptZero' : 'auto'
  })
}

export function portfolioPanel(data?: Portfolio): Panel {
  if (!data) return {
    label: 'Sightline', title: 'No portfolio',
    rows: [['Sync or import', ''], ['on your phone', '']]
  }
  const prefix = data.currency === 'USD' ? '$' : data.currency + ' '
  const rows: MenuRow[] = []
  if (data.daily != null) rows.push(['Day P&L', money(data.daily, true)])
  if (data.unrealized != null) rows.push(['Unrealized', money(data.unrealized, true)])
  if (data.daily == null && data.realized != null) rows.push(['Realized', money(data.realized, true)])
  if (data.cash != null) rows.push(['Cash', prefix + money(data.cash)])
  if (rows.length < 3) rows.push(['Holdings', String(data.holdings.length)])
  if (data.coverage) {
    const { count, complete } = data.coverage
    return {
      label: 'Est. · ' + count + '/' + data.holdings.length + ' priced',
      title: data.net === null ? 'NAV unavailable' : prefix + money(data.net, false, false),
      rows: complete ? rows.map(([k, v]) => [k === 'Cash' || k === 'Realized' ? 'Rpt ' + k : k, v]) :
        [['Partial coverage', ''], ['Check phone', ''], [data.period ?? '', '']]
    }
  }
  return {
    label: data.period && /^\d{4}-\d{2}-\d{2}$/.test(data.period) ? 'As of ' + data.period : (data.source?.label || 'Portfolio'),
    title: data.net == null ? data.currency : prefix + money(data.net, false, false),
    rows
  }
}

export function glassMenu(show: (page: MenuPage) => void) {
  let choices: Choice[] = []
  let panel: Panel
  let goBack: () => void
  let pageOffset = 0

  function draw() {
    show({ panel, items: choices.map(([label]) => label) })
  }

  function select(index: number) {
    const choice = choices[index]
    if (!choice?.[1]) return
    if (!choice[2]) choices = []
    choice[1]()
  }

  function open(heading: Panel, options: Choice[], back: () => void, offset = 0) {
    // Double tap goes back. Reserve list rows only for paging.
    // A favorite may have been removed while viewing the last page.
    if (offset >= options.length) offset = options.length ? Math.floor((options.length - 1) / 19) * 19 : 0
    pageOffset = offset
    const more = options.length - offset > 20
    const end = more ? offset + 19 : options.length
    panel = heading
    if (more || offset) {
      const range = (offset + 1) + '–' + end + ' / ' + options.length
      panel = heading.wide ? { ...heading, title: range } : { ...heading, rows: [['Showing', range], ...heading.rows.slice(1)] }
    }
    goBack = offset ? () => open(heading, options, back, offset - 19) : back
    choices = options.slice(offset, end)
    if (more) choices.push(['More…', () => open(heading, options, back, end)])
    draw()
  }

  return {
    get offset() { return pageOffset },
    get active() { return choices.length > 0 },
    open, select,
    close() { choices = [] },
    back() {
      choices = []
      goBack()
    },
    // Normally the G2 scrolls locally, then reports the selected list index.
    // Hosts sending only system gestures focus the first row after a rebuild.
    navigate(action: number | 'tap') {
      if (!choices.length) return
      if (action === 'tap') return select(0)
      if (action === 1) choices.push(choices.shift()!)
      else choices.unshift(choices.pop()!)
      draw()
    }
  }
}
