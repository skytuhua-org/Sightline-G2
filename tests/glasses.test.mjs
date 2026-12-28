import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as drain } from 'node:timers/promises'
import {
  DeviceConnectType, ImageRawDataUpdateResult, OsEventTypeList as Event, StartUpPageCreateResult
} from '@evenrealities/even_hub_sdk'
import { glasses } from '../src/glasses.ts'
import { message } from '../src/display.ts'

const page = {
  panel: { label: 'Portfolio', title: '$124,500', rows: [['Cash', '$14,200']] },
  items: ['Portfolio', 'Holdings', 'Overview']
}

function setup(t, rejectPatch = false, hangMethod) {
  const layouts = [], images = [], updates = [], actions = [], statuses = [], timers = [], encodes = []
  let nextTimer = 1
  const clock = {
    timers,
    now: 0,
    fire(ms) {
      let count = 0
      for (const timer of [...timers]) {
        if (timer.ms !== ms || timer.cleared || timer.done) continue
        timer.done = true
        count++
        timer.fn()
      }
      return count
    },
    advance(ms) {
      const target = clock.now + ms
      for (;;) {
        const next = timers
          .filter(timer => !timer.cleared && !timer.done && timer.due <= target)
          .sort((a, b) => a.due - b.due)[0]
        if (!next) break
        clock.now = next.due
        next.done = true
        next.fn()
      }
      clock.now = target
    }
  }
  const host = {
    onEvenHubEvent(fn) { this.emit = fn },
    onDeviceStatusChanged(fn) { this.status = fn },
    async createStartUpPageContainer(config) { layouts.push(config); return StartUpPageCreateResult.success },
    async rebuildPageContainer(config) { layouts.push(config); return true },
    async textContainerUpgrade(update) { updates.push(update); return !rejectPatch },
    async updateImageRawData(image) {
      images.push(image.containerName)
      return ImageRawDataUpdateResult.success
    }
  }
  if (hangMethod) {
    const original = host[hangMethod]
    let hanging = true
    host[hangMethod] = function (...args) {
      if (hanging) {
        hanging = false
        return new Promise(() => {})
      }
      return original.apply(this, args)
    }
  }
  globalThis.window = {
    setTimeout(fn, ms) {
      const timer = { id: nextTimer++, fn, ms, due: clock.now + ms, done: false, cleared: false }
      timers.push(timer)
      return timer.id
    },
    clearTimeout(id) {
      const timer = timers.find(timer => timer.id === id)
      if (timer) timer.cleared = true
    }
  }
  globalThis.document = {
    createElement() {
      return {
        getContext() {
          return {
            canvas: this, fillRect() {}, fillText() {}, stroke() {}, drawImage() {}, putImageData() {},
            getImageData() { return { data: new Uint8Array(4) } }
          }
        },
        toBlob(callback) { encodes.push(1); callback(new Blob(['tile'])) }
      }
    }
  }
  t.after(async () => {
    // Exit, then let a call left hanging time out, so it does not hold up the next test.
    host.emit?.({ sysEvent: { eventType: Event.SYSTEM_EXIT_EVENT } })
    clock.advance(8000)
    await flushGlasses()
    delete globalThis.window
    delete globalThis.document
  })
  const display = glasses((text, ready) => statuses.push([text, ready]), action => actions.push(action), async () => host)
  display.showList(page)
  return { display, host, layouts, images, updates, actions, statuses, clock, encodes }
}

async function flushGlasses() {
  for (let i = 0; i < 8; i++) await drain()
}

test('native scroll and matching pages send nothing, refresh patches only changed text', async t => {
  const { display, host, layouts, images, updates, actions } = setup(t)
  await drain()
  assert.deepEqual(images, [])
  host.emit({ listEvent: { eventType: Event.SCROLL_BOTTOM_EVENT } })
  display.showList(structuredClone(page))
  await drain()
  assert.deepEqual(actions, [])
  assert.equal(updates.length, 0)
  const changed = structuredClone(page)
  changed.panel.rows[0][1] = '$9'
  display.showList(changed)
  await drain()
  assert.deepEqual(updates.map(item => item.content), ['$9'])
  assert.equal(layouts.length, 1)
  assert.deepEqual(images, [])
  host.emit({ listEvent: { currentSelectItemIndex: 1 } })
  assert.deepEqual(actions, [{ select: 1 }])
  host.status({ connectType: DeviceConnectType.Disconnected })
  host.status({ connectType: DeviceConnectType.Connected })
  await drain()
  assert.equal(layouts.length, 2)
  assert.deepEqual(images, [])
})

test('failed text patch rebuilds natively, including transitions to wide lists and grids', async t => {
  const { layouts, images, display } = setup(t, true)
  await drain()
  const panel = { ...page.panel, title: '$100' }
  display.showList({ ...page, panel })
  await drain()
  assert.equal(layouts.length, 2)
  assert.ok(layouts[1].textObject.some(text => text.content === panel.title))
  display.showList({ panel: { ...panel, wide: true }, items: ['AAPL'] })
  await drain()
  display.showList({ panel, items: [] })
  await drain()
  assert.equal(layouts.length, 4)
  assert.ok(layouts.every(layout => !layout.imageObject?.length))
  assert.deepEqual(images, [])
})

test('loading text costs no tiles and unchanged chart frames are not resent', async t => {
  const { layouts, images, display } = setup(t)
  await drain()
  display.show(message('AAPL', 'Loading chart…'))
  await drain()
  assert.deepEqual(images, [])
  assert.equal(layouts.at(-1).textObject[1].content, 'Loading chart…')
  display.show({})
  await drain()
  display.show({})
  await drain()
  assert.deepEqual(images, ['chart0', 'chart1', 'chart2', 'chart3'])
  display.showList(page)
  await drain()
  assert.equal(images.length, 4)
})

test('repeating the identical chart frame skips tile encoding and sending entirely', async t => {
  const { display, images, encodes } = setup(t)
  await drain()
  const frame = {}
  display.show(frame)
  await flushGlasses()
  assert.deepEqual(images, ['chart0', 'chart1', 'chart2', 'chart3'])
  assert.equal(encodes.length, 4)
  display.show(frame)
  await flushGlasses()
  assert.equal(encodes.length, 4, 'identical frame must not be re-encoded')
  assert.equal(images.length, 4, 'identical frame must not be resent')
  display.show({})
  await flushGlasses()
  assert.equal(encodes.length, 8, 'a new frame object is encoded')
  assert.equal(images.length, 4, 'byte-identical tiles still dedupe network sends')
})

test('a reconnect rebuild resends the identical frame tiles but does not re-encode them', async t => {
  const { display, host, images, encodes } = setup(t)
  await drain()
  const frame = {}
  display.show(frame)
  await flushGlasses()
  assert.equal(images.length, 4)
  assert.equal(encodes.length, 4)
  host.status({ connectType: DeviceConnectType.Disconnected })
  host.status({ connectType: DeviceConnectType.Connected })
  await flushGlasses()
  assert.equal(images.length, 8, 'tiles are resent because glasses memory cannot be trusted after reconnect')
  assert.equal(encodes.length, 4, 'encoding is a pure function of frame pixels and is not repeated')
})

test('navigating away from the chart invalidates the identical-frame send skip', async t => {
  const { display, images, encodes } = setup(t)
  await drain()
  const frame = {}
  display.show(frame)
  await flushGlasses()
  assert.equal(images.length, 4)
  display.showList(page)
  await flushGlasses()
  display.show(frame)
  await flushGlasses()
  assert.equal(images.length, 8, 'tiles are resent after non-chart navigation replaced the page')
  assert.equal(encodes.length, 4, 'pixels are unchanged so no re-encoding is needed')
})

test('synchronous menu changes send only the latest layout', async t => {
  const { display, layouts, images } = setup(t)
  await drain()
  display.showList({ ...page, items: ['Intermediate'] })
  display.showList({ ...page, items: ['Latest'] })
  await drain()
  assert.equal(layouts.length, 2)
  assert.equal(layouts.at(-1).listObject[0].itemContainer.itemName[0], 'Latest')
  assert.deepEqual(images, [])
})

test('NAV refresh updates the heading without rebuilding the focused list', async t => {
  const { display, layouts, images, updates } = setup(t)
  await drain()
  display.showList({ ...page, panel: { ...page.panel, title: '$126,000' } })
  await drain()
  assert.equal(layouts.length, 1)
  assert.deepEqual(images, [])
  assert.deepEqual(updates.map(item => item.content), ['$126,000'])
})

test('one double tap delivered through list and system events only goes back once', async t => {
  const { host, actions, images } = setup(t)
  await drain()
  host.emit({ listEvent: { eventType: Event.DOUBLE_CLICK_EVENT } })
  host.emit({ sysEvent: { eventType: Event.DOUBLE_CLICK_EVENT } })
  assert.deepEqual(actions, ['back'])
  assert.deepEqual(images, [])
})

test('bundled listEvent without eventType plus sysEvent DOUBLE_CLICK_EVENT emits back instead of select(0)', async t => {
  const { host, actions } = setup(t)
  await drain()
  host.emit({ listEvent: { currentSelectItemIndex: 0 }, sysEvent: { eventType: Event.DOUBLE_CLICK_EVENT } })
  assert.deepEqual(actions, ['back'])
})

test('foreground and reconnect redraw the current menu without sending navigation gestures', async t => {
  const { host, actions, layouts, images, display } = setup(t)
  await drain()
  const picker = { panel: { label: 'Zoom', title: '12 bars', rows: [] }, items: ['6 bars', '12 bars'] }
  display.showList(picker)
  await drain()
  host.emit({ sysEvent: { eventType: Event.FOREGROUND_EXIT_EVENT } })
  host.emit({ sysEvent: { eventType: Event.FOREGROUND_ENTER_EVENT } })
  await drain()
  assert.deepEqual(layouts.at(-1).listObject[0].itemContainer.itemName, picker.items)
  host.status({ connectType: DeviceConnectType.Disconnected })
  host.status({ connectType: DeviceConnectType.Connected })
  await drain()
  assert.equal(layouts.length, 4)
  assert.deepEqual(layouts.at(-1).listObject[0].itemContainer.itemName, picker.items)
  assert.deepEqual(actions, ['cancel', 'cancel'])
  assert.deepEqual(images, [])
})

test('declining the system exit dialog keeps every gesture working', async t => {
  // On hardware the exit dialog sends FOREGROUND_ENTER when it opens and FOREGROUND_EXIT when it closes.
  const { host, actions, layouts } = setup(t)
  const realNow = Date.now
  let now = 1_000_000
  Date.now = () => now
  t.after(() => { Date.now = realNow })
  await flushGlasses()
  for (let attempt = 1; attempt <= 3; attempt++) {
    now += 1000
    host.emit({ sysEvent: { eventType: Event.DOUBLE_CLICK_EVENT } })
    assert.equal(actions.filter(action => action === 'back').length, attempt)
    host.emit({ sysEvent: { eventType: Event.FOREGROUND_ENTER_EVENT } })
    host.emit({ sysEvent: { eventType: Event.FOREGROUND_EXIT_EVENT } })
    const layoutCount = layouts.length
    await flushGlasses()
    assert.ok(layouts.length > layoutCount, 'closing the dialog must redraw the current page')
  }
  host.emit({ sysEvent: { eventType: Event.CLICK_EVENT } })
  assert.equal(actions.at(-1), 'tap')
})

test('a foreground exit after a real exit does not revive input', async t => {
  const { host, actions, layouts } = setup(t)
  await flushGlasses()
  for (const events of [
    [{ sysEvent: { eventType: Event.SYSTEM_EXIT_EVENT } }, { sysEvent: { eventType: Event.FOREGROUND_EXIT_EVENT } }],
    [{ sysEvent: { eventType: Event.FOREGROUND_EXIT_EVENT }, textEvent: { eventType: Event.SYSTEM_EXIT_EVENT } }]
  ]) {
    host.emit({ sysEvent: { eventType: Event.FOREGROUND_ENTER_EVENT } })
    await flushGlasses()
    const layoutCount = layouts.length
    for (const event of events) host.emit(event)
    await flushGlasses()
    const actionCount = actions.length
    host.emit({ sysEvent: { eventType: Event.CLICK_EVENT } })
    assert.equal(actions.length, actionCount)
    assert.equal(layouts.length, layoutCount)
  }
})

test('redraws rejected after a foreground exit stop retrying until the user is back', async t => {
  const { host, layouts, statuses, clock } = setup(t)
  await flushGlasses()
  const rebuildPage = host.rebuildPageContainer
  let attempts = 0
  host.rebuildPageContainer = async () => { attempts++; return false }
  host.emit({ sysEvent: { eventType: Event.FOREGROUND_EXIT_EVENT } })
  await flushGlasses()
  for (let i = 0; i < 10; i++) {
    clock.advance(4000)
    await flushGlasses()
  }
  assert.equal(attempts, 3)
  assert.deepEqual(statuses.at(-1), ['G2 · paused', false])

  host.rebuildPageContainer = rebuildPage
  const layoutCount = layouts.length
  host.emit({ sysEvent: { eventType: Event.CLICK_EVENT } })
  await flushGlasses()
  assert.equal(layouts.length, layoutCount + 1, 'input proves the page is back, so redraw it')
  assert.deepEqual(statuses.at(-1), ['G2 · menu', true])
})

test('exited glasses ignore stray input until foreground enter re-enables it', async t => {
  const { host, actions, layouts } = setup(t)
  await flushGlasses()
  const strayEvents = [
    { sysEvent: { eventType: Event.SCROLL_TOP_EVENT } },
    { textEvent: { eventType: Event.SCROLL_BOTTOM_EVENT } },
    { sysEvent: { eventType: Event.CLICK_EVENT } },
    { textEvent: { eventType: Event.DOUBLE_CLICK_EVENT } },
    { sysEvent: { eventType: Event.LONG_PRESS_EVENT } },
    { textEvent: { eventType: Event.LONG_PRESS_RELEASE_EVENT } },
    { listEvent: { eventType: Event.CLICK_EVENT, currentSelectItemIndex: 2 } },
    { listEvent: { eventType: Event.DOUBLE_CLICK_EVENT } },
    { listEvent: { eventType: Event.LONG_PRESS_EVENT } }
  ]

  for (const exitType of [Event.SYSTEM_EXIT_EVENT, Event.ABNORMAL_EXIT_EVENT]) {
    host.emit({ sysEvent: { eventType: Event.FOREGROUND_ENTER_EVENT } })
    await flushGlasses()
    host.emit({ sysEvent: { eventType: exitType } })
    assert.equal(actions.at(-1), 'cancel')
    const actionCount = actions.length
    const layoutCount = layouts.length

    for (const event of strayEvents) host.emit(event)
    await flushGlasses()

    assert.equal(actions.length, actionCount, `stray input after exit ${exitType} must not emit gestures`)
    assert.equal(layouts.length, layoutCount, `stray input after exit ${exitType} must not mutate the menu`)
  }

  host.emit({ sysEvent: { eventType: Event.FOREGROUND_ENTER_EVENT } })
  await flushGlasses()
  const actionCount = actions.length
  host.emit({ sysEvent: { eventType: Event.SCROLL_TOP_EVENT } })
  host.emit({ textEvent: { eventType: Event.SCROLL_BOTTOM_EVENT } })
  host.emit({ sysEvent: { eventType: Event.CLICK_EVENT } })
  host.emit({ textEvent: { eventType: Event.LONG_PRESS_EVENT } })
  host.emit({ sysEvent: { eventType: Event.LONG_PRESS_RELEASE_EVENT } })
  host.emit({ listEvent: { eventType: Event.CLICK_EVENT, currentSelectItemIndex: 2 } })
  host.emit({ textEvent: { eventType: Event.DOUBLE_CLICK_EVENT } })
  assert.deepEqual(actions.slice(actionCount), [-1, 1, 'tap', 'hold', 'release', { select: 2 }, 'back'])
})

test('a lifecycle event bundled with stale list input wins before dispatch', async t => {
  const { host, actions } = setup(t)
  await flushGlasses()
  host.emit({ sysEvent: { eventType: Event.SYSTEM_EXIT_EVENT } })
  assert.equal(actions.at(-1), 'cancel')
  const afterExit = actions.length

  host.emit({
    listEvent: { eventType: Event.CLICK_EVENT, currentSelectItemIndex: 2 },
    sysEvent: { eventType: Event.FOREGROUND_ENTER_EVENT }
  })
  await flushGlasses()
  assert.equal(actions.length, afterExit, 'bundled stale list input must not emit a select while inactive')

  host.emit({ sysEvent: { eventType: Event.CLICK_EVENT } })
  assert.equal(actions.at(-1), 'tap', 'bundled foreground enter must still reactivate input')
})

test('a lifecycle text event is not hidden by a bundled non-lifecycle system event', async t => {
  const { host, actions } = setup(t)
  await flushGlasses()
  host.emit({ sysEvent: { eventType: Event.SYSTEM_EXIT_EVENT } })
  assert.equal(actions.at(-1), 'cancel')

  host.emit({
    sysEvent: { eventType: Event.CLICK_EVENT },
    textEvent: { eventType: Event.FOREGROUND_ENTER_EVENT }
  })
  await flushGlasses()
  host.emit({ sysEvent: { eventType: Event.CLICK_EVENT } })
  assert.equal(actions.at(-1), 'tap', 'foreground enter must win regardless of which input field carries it')
})

test('a hung page create times out and retry recovers the menu flush', async t => {
  const { layouts, statuses, clock } = setup(t, false, 'createStartUpPageContainer')
  await drain()
  assert.equal(layouts.length, 0)
  assert.equal(clock.fire(8000), 1)
  await flushGlasses()
  assert.deepEqual(statuses.at(-1), ['G2 · retrying', false])
  assert.equal(clock.fire(1000), 1)
  await flushGlasses()
  assert.equal(layouts.length, 1)
  assert.deepEqual(statuses.at(-1), ['G2 · menu', true])
})

test('a hung page rebuild times out and retry recovers the menu flush', async t => {
  const { display, layouts, statuses, clock } = setup(t, false, 'rebuildPageContainer')
  await drain()
  assert.equal(layouts.length, 1)
  display.showList({ ...page, items: ['Different layout'] })
  await drain()
  assert.equal(layouts.length, 1)
  assert.equal(clock.fire(8000), 1)
  await flushGlasses()
  assert.deepEqual(statuses.at(-1), ['G2 · retrying', false])
  assert.equal(clock.fire(1000), 1)
  await flushGlasses()
  assert.equal(layouts.length, 2)
  assert.deepEqual(layouts.at(-1).listObject[0].itemContainer.itemName, ['Different layout'])
  assert.deepEqual(statuses.at(-1), ['G2 · menu', true])
})

test('a hung text patch falls back to a bounded native rebuild', async t => {
  const { display, layouts, statuses, clock } = setup(t, false, 'textContainerUpgrade')
  await drain()
  const changed = structuredClone(page)
  changed.panel.rows[0][1] = '$9'
  display.showList(changed)
  await drain()
  assert.equal(layouts.length, 1)
  assert.equal(clock.fire(8000), 1)
  await flushGlasses()
  assert.equal(layouts.length, 2)
  assert.ok(layouts.at(-1).textObject.some(text => text.content === '$9'))
  assert.deepEqual(statuses.at(-1), ['G2 · menu', true])
})

test('a hung image send times out and retry resends the current chart', async t => {
  const { display, images, statuses, clock } = setup(t, false, 'updateImageRawData')
  await drain()
  display.show({})
  await drain()
  assert.deepEqual(images, [])
  assert.equal(clock.fire(8000), 1)
  await flushGlasses()
  assert.deepEqual(statuses.at(-1), ['G2 · retrying', false])
  assert.equal(clock.fire(1000), 1)
  await flushGlasses()
  assert.deepEqual(images, ['chart0', 'chart1', 'chart2', 'chart3'])
  assert.deepEqual(statuses.at(-1), ['G2 · sent', true])
})

test('the flush watchdog tolerates the worst-case bounded patch plus rebuild sequence', async t => {
  const { display, host, statuses, clock } = setup(t, false, 'textContainerUpgrade')
  await drain()
  host.rebuildPageContainer = () => new Promise(() => {})
  const changed = structuredClone(page)
  changed.panel.rows[0][1] = '$9'
  display.showList(changed)
  await drain()

  clock.advance(8000)
  await flushGlasses()
  clock.advance(7000)
  await flushGlasses()
  clock.advance(1000)
  await flushGlasses()

  assert.deepEqual(statuses.filter(([text]) => text.includes('stalled')), [])
  assert.deepEqual(statuses.at(-1), ['G2 · retrying', false])
})

test('the flush watchdog tolerates serialized slow transports beyond 17 seconds in one flush', async t => {
  const { display, host, images, statuses, clock } = setup(t)
  await drain()
  host.updateImageRawData = image => new Promise(resolve => {
    window.setTimeout(() => {
      images.push(image.containerName)
      resolve(ImageRawDataUpdateResult.success)
    }, 5000)
  })
  display.show({})
  await drain()
  // Four serialized tile sends at five seconds each: 20 seconds of legitimate work.
  for (let tile = 0; tile < 4; tile++) {
    clock.advance(5000)
    await flushGlasses()
  }
  assert.deepEqual(images, ['chart0', 'chart1', 'chart2', 'chart3'])
  assert.deepEqual(statuses.filter(([text]) => text.includes('stalled')), [])
  assert.deepEqual(statuses.at(-1), ['G2 · sent', true])
})

test('consecutive transport failures back off to the four second retry cadence', async t => {
  const { host, statuses, clock } = setup(t, false, 'createStartUpPageContainer')
  host.createStartUpPageContainer = () => new Promise(() => {})
  await drain()
  assert.equal(clock.fire(8000), 1)
  await flushGlasses()
  assert.deepEqual(statuses.at(-1), ['G2 · retrying', false])
  assert.equal(clock.fire(1000), 1, 'first retry fires quickly')
  await flushGlasses()
  assert.equal(clock.fire(8000), 1, 'the retried flush times out again')
  await flushGlasses()
  assert.deepEqual(statuses.at(-1), ['G2 · retrying', false])
  assert.equal(clock.fire(1000), 0, 'no fast retry after a consecutive failure')
  assert.equal(clock.fire(4000), 1, 'second consecutive retry backs off to four seconds')
})

test('a successful recovery restores the fast first retry for the next failure', async t => {
  const { display, host, layouts, statuses, clock } = setup(t, false, 'createStartUpPageContainer')
  await drain()
  assert.equal(clock.fire(8000), 1)
  await flushGlasses()
  assert.equal(clock.fire(1000), 1)
  await flushGlasses()
  assert.equal(layouts.length, 1)
  assert.deepEqual(statuses.at(-1), ['G2 · menu', true])
  host.rebuildPageContainer = () => new Promise(() => {})
  display.showList({ ...page, items: ['New layout'] })
  await drain()
  assert.equal(clock.fire(8000), 1)
  await flushGlasses()
  assert.deepEqual(statuses.at(-1), ['G2 · retrying', false])
  assert.equal(clock.fire(1000), 1, 'a fresh failure after recovery gets the fast retry again')
  assert.equal(clock.fire(4000), 0)
})

test('a late-settling timed-out patch invalidates recovery state and resends the current layout', async t => {
  const { display, host, layouts, clock } = setup(t)
  await drain()
  let finishPatch
  host.textContainerUpgrade = () => new Promise(resolve => { finishPatch = () => resolve(true) })
  const changed = structuredClone(page)
  changed.panel.rows[0][1] = '$9'
  display.showList(changed)
  await drain()

  clock.advance(8000)
  await flushGlasses()
  assert.equal(layouts.length, 2)
  finishPatch()
  await flushGlasses()
  assert.equal(layouts.length, 3)
  assert.ok(layouts.at(-1).textObject.some(text => text.content === '$9'))
})

test('a tap made while a new list is being drawn does not act on the new list', async t => {
  const { display, host, actions } = setup(t)
  await drain()
  let finish
  host.rebuildPageContainer = () => new Promise(resolve => { finish = () => resolve(true) })
  display.showList({ ...page, items: ['MSFT', 'AMD', 'META'] })
  await drain()
  host.emit({ listEvent: { eventType: Event.CLICK_EVENT, currentSelectItemIndex: 1 } })
  assert.deepEqual(actions, [], 'the finger was on the old list')
  finish()
  await flushGlasses()
  host.emit({ listEvent: { eventType: Event.CLICK_EVENT, currentSelectItemIndex: 1 } })
  assert.deepEqual(actions, [{ select: 1 }])
})

test('an identical page that arrives while drawing is not drawn twice', async t => {
  const { display, host, layouts } = setup(t)
  await drain()
  const next = { ...page, items: ['MSFT', 'AMD'] }
  const rebuild = host.rebuildPageContainer
  host.rebuildPageContainer = async function (config) {
    display.showList(structuredClone(next))
    host.rebuildPageContainer = rebuild
    return rebuild.call(this, config)
  }
  display.showList(next)
  await flushGlasses()
  assert.equal(layouts.length, 2)
})
