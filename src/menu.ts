import { canvas } from './display.ts'

export type Choice = [label: string, run: () => void]

export function glassMenu(
  show: (frame: HTMLCanvasElement) => void,
  showNative?: (title: string, items: string[], panel?: HTMLCanvasElement) => void
) {
  let choices: Choice[] = []
  let cursor = 0
  let title = ''
  let panel: HTMLCanvasElement | undefined
  let goBack: () => void

  function draw() {
    if (showNative) {
      showNative(title, choices.map(([label]) => label), panel)
      return
    }
    const ctx = canvas().getContext('2d')!
    ctx.fillStyle = 'black'
    ctx.fillRect(0, 0, 576, 288)
    ctx.fillStyle = 'white'
    ctx.font = 'bold 23px sans-serif'
    ctx.fillText(title, 10, 26, 460)
    ctx.textAlign = 'right'
    ctx.fillText((cursor + 1) + ' / ' + choices.length, 566, 26)
    ctx.textAlign = 'left'
    const first = Math.max(0, Math.min(cursor - 2, choices.length - 5))
    choices.slice(first, first + 5).forEach(([label], index) => {
      const active = cursor === first + index
      const top = 39 + index * 49
      if (active) {
        ctx.fillStyle = 'white'
        ctx.fillRect(2, top, 572, 46)
      }
      ctx.fillStyle = active ? 'black' : 'white'
      ctx.font = 'bold 27px sans-serif'
      ctx.fillText(label, 15, top + 33, 544)
    })
    show(ctx.canvas)
  }

  return {
    get active() { return choices.length > 0 },
    returnsTo(action: () => void) { return choices.length > 0 && goBack === action },
    open(heading: string, options: Choice[], back: () => void, selectedIndex = 0, detail?: HTMLCanvasElement, backLabel = 'Back') {
      title = heading
      panel = detail
      choices = [...options, [backLabel, back]]
      goBack = back
      cursor = Math.max(0, selectedIndex)
      draw()
    },
    close() { choices = [] },
    back() {
      choices = []
      goBack()
    },
    select(index: number) {
      const choice = choices[index]
      if (!choice) return
      choices = []
      choice[1]()
    },
    navigate(action: number | 'tap') {
      if (action === 'tap') {
        const run = choices[cursor][1]
        choices = []
        run()
        return
      }
      cursor = (cursor + action + choices.length) % choices.length
      draw()
    }
  }
}
