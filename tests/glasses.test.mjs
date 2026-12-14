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
  items: ['Portfolio stats', 'Portfolio charts', 'Exit…']
}

function setup(t, rejectHeading = false) {
  const layouts = [], images = [], updates = [], actions = []
  const host = {
    onEvenHubEvent(fn) { this.emit = fn },
    onDeviceStatusChanged(fn) { this.status = fn },
    async createStartUpPageContainer(config) { layouts.push(config); return StartUpPageCreateResult.success },
    async rebuildPageContainer(config) { layouts.push(config); return true },
    async textContainerUpgrade(update) { updates.push(update); return true },
    async updateImageRawData(image) {
      images.push(image.containerName)
      if (rejectHeading && image.containerName === 'heading') throw Error('Unsupported image')
      return ImageRawDataUpdateResult.success
    }
  }
  globalThis.window = { setTimeout }
  globalThis.Path2D = class {}
  globalThis.document = {
    body: { dataset: { role: 'standalone' } },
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
    delete globalThis.Path2D
  })
  const display = glasses(() => {}, action => actions.push(action), async () => host)
  display.showList(page)
  return { display, host, layouts, images, updates, actions }
}

test('native scroll and matching pages send nothing, refresh patches only changed text', async t => {
  const { display, host, layouts, images, updates, actions } = setup(t)
  await drain()
  assert.deepEqual(images, ['heading'])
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
  assert.deepEqual(images, ['heading'])
  host.emit({ listEvent: { currentSelectItemIndex: 1 } })
  assert.deepEqual(actions, [{ select: 1 }])
  host.status({ connectType: DeviceConnectType.Disconnected })
  host.status({ connectType: DeviceConnectType.Connected })
  await drain()
  assert.equal(layouts.length, 2)
  assert.deepEqual(images, ['heading', 'heading'])
})

test('an unsupported heading falls back to native text and stays native', async t => {
  const { layouts, images, display } = setup(t, true)
  await drain()
  assert.equal(layouts.length, 2)
  assert.ok(layouts[1].textObject.some(text => text.content === page.panel.title))
  display.showList({ ...page, items: ['Other'] })
  await drain()
  assert.equal(layouts.at(-1).imageObject.length, 0)
  assert.deepEqual(images, ['heading'])
})

test('loading text costs no tiles and unchanged chart frames are not resent', async t => {
  const { layouts, images, display } = setup(t)
  await drain()
  display.show(message('AAPL', 'Loading chart…'))
  await drain()
  assert.deepEqual(images, ['heading'])
  assert.equal(layouts.at(-1).textObject[1].content, 'Loading chart…')
  display.show({})
  await drain()
  display.show({})
  await drain()
  assert.deepEqual(images, ['heading', 'chart0', 'chart1', 'chart2', 'chart3'])
  display.showList(page)
  await drain()
  assert.equal(images.at(-1), 'heading')
})

test('a menu superseded during rebuild skips its bitmap', async t => {
  const { display, layouts, images } = setup(t)
  await drain()
  display.showList({ ...page, items: ['Intermediate'] })
  display.showList({ ...page, items: ['Latest'] })
  await drain()
  assert.equal(layouts.at(-1).listObject[0].itemContainer.itemName[0], 'Latest')
  assert.deepEqual(images, ['heading', 'heading'])
})

test('NAV refresh updates the heading without rebuilding the focused list', async t => {
  const { display, layouts, images, updates } = setup(t)
  await drain()
  display.showList({ ...page, panel: { ...page.panel, title: '$126,000' } })
  await drain()
  assert.equal(layouts.length, 1)
  assert.deepEqual(images, ['heading', 'heading'])
  assert.equal(updates.length, 0)
})
