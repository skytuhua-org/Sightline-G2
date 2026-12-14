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
  items: ['Portfolio', 'Holdings', 'Quotes & charts']
}

function setup(t, rejectPatch = false) {
  const layouts = [], images = [], updates = [], actions = []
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
  globalThis.window = { setTimeout }
  globalThis.document = {
    createElement() {
      return {
        getContext() {
          return {
            canvas: this, fillRect() {}, fillText() {}, stroke() {}, drawImage() {}, putImageData() {},
            getImageData() { return { data: new Uint8Array(4) } }
          }
        },
        toBlob(callback) { callback(new Blob(['tile'])) }
      }
    }
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
  })
  const display = glasses(() => {}, action => actions.push(action), async () => host)
  display.showList(page)
  return { display, host, layouts, images, updates, actions }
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
