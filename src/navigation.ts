// Only screens go into history. Swiping symbols, refreshing prices and
// applying a setting update the current screen without adding a Back step.
export type Screen = 'portfolio' | 'home' | 'holdings' | 'favorites' | 'movers' |
  'overview' | 'quote' | 'chart' | 'options' | 'setting' | 'exit' | 'snapshot'

export function navigation() {
  const path: { screen: Screen, offset: number }[] = [{ screen: 'portfolio', offset: 0 }]
  const current = () => path[path.length - 1]
  function push(screen: Screen) {
    if (current().screen === screen) return
    path.push({ screen, offset: 0 })
  }
  function dismissOptions() {
    while (current().screen === 'setting' || current().screen === 'options') {
      if (path.length <= 1) break
      path.pop()
    }
  }
  return {
    get screen() { return current().screen },
    get offset() { return current().offset },
    set offset(value: number) { current().offset = value },
    contains(screen: Screen) { return path.some(entry => entry.screen === screen) },
    reset(...screens: Screen[]) {
      path.length = 1
      for (const screen of screens) push(screen)
    },
    push,
    dismissOptions,
    back() {
      if (path.length > 1) path.pop()
      return current().screen
    }
  }
}
