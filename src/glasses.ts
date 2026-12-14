import {
  CreateStartUpPageContainer, DeviceConnectType, type EvenAppBridge,
  ImageContainerProperty, ImageRawDataUpdate, ImageRawDataUpdateResult,
  OsEventTypeList as Event, RebuildPageContainer, StartUpPageCreateResult,
  TextContainerProperty, TextContainerUpgrade, waitForEvenAppBridge
} from '@evenrealities/even_hub_sdk'
import { canvas, messageText, png } from './display.ts'
import type { MenuPage } from './menu.ts'
import { listLayout } from './menuLayout.ts'

const tiles = Array.from({ length: 4 }, (_, index) => new ImageContainerProperty({
  containerID: index + 2, containerName: 'chart' + index, zOrderIndex: index + 2,
  width: 288, height: 144, xPosition: index % 2 * 288, yPosition: Math.floor(index / 2) * 144
}))

const imageLayout = {
  containerTotalNum: 5, imageObject: tiles,
  textObject: [new TextContainerProperty({
    containerID: 1, containerName: 'touch', zOrderIndex: 1, content: ' ',
    xPosition: 0, yPosition: 0, width: 576, height: 288, isEventCapture: 1
  })]
}

function messageLayout(title: string, detail: string) {
  return {
    containerTotalNum: 2,
    textObject: [
      new TextContainerProperty({
        containerID: 1, containerName: 'subject', zOrderIndex: 1, content: title,
        xPosition: 24, yPosition: 76, width: 528, height: 42, isEventCapture: 1
      }),
      new TextContainerProperty({
        containerID: 2, containerName: 'detail', zOrderIndex: 2, content: detail, textColor: 3,
        xPosition: 24, yPosition: 126, width: 528, height: 140, isEventCapture: 0
      })
    ]
  }
}

export type Action = 'tap' | 'back' | 'hold' | 'release' | 'cancel' | 1 | -1 | { select: number }
type Target = { kind: 'image', frame: HTMLCanvasElement } | { kind: 'list', page: MenuPage }

export function glasses(
  status: (text: string, ready: boolean) => void,
  gesture: (action: Action) => void,
  getBridge = waitForEvenAppBridge
) {
  let bridge: EvenAppBridge | undefined
  let latest: Target | undefined
  let current: Target | undefined
  let onChart = false
  let busy = false
  let connected = true
  let active = true
  let created = false
  let rebuild = false
  let retry: number | undefined
  let lastBack = 0
  let lastPage: MenuPage | undefined
  const sent: (Uint8Array | undefined)[] = [undefined, undefined, undefined, undefined]

  function sameBytes(a: Uint8Array | undefined, b: Uint8Array) {
    if (!a || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }

  async function applyPage(host: EvenAppBridge, config: object) {
    if (!created) {
      const result = await host.createStartUpPageContainer(new CreateStartUpPageContainer(config))
      if (result !== StartUpPageCreateResult.success) throw Error('G2 setup failed')
      created = true
    } else {
      if (!await host.rebuildPageContainer(new RebuildPageContainer(config))) throw Error('Rebuild failed')
    }
    sent.fill(undefined)
    lastPage = undefined
    onChart = config === imageLayout
  }

  function superseded() {
    return !active || !connected || rebuild || !!latest
  }

  async function sendImage(host: EvenAppBridge, part: ImageContainerProperty, imageData: Uint8Array) {
    const result = await host.updateImageRawData(new ImageRawDataUpdate({
      containerID: part.containerID, containerName: part.containerName, imageData
    }))
    if (result !== ImageRawDataUpdateResult.success) throw Error(result)
  }

  async function sendMenu(host: EvenAppBridge, page: MenuPage) {
    const previous = rebuild ? undefined : lastPage
    rebuild = false
    lastPage = undefined
    const layout = listLayout(page)
    if (previous && previous.panel.wide === page.panel.wide &&
        JSON.stringify(previous.items) === JSON.stringify(page.items)) {
      const old = listLayout(previous).textObject
      const sameGeometry = old.length === layout.textObject.length && old.every((part, index) => {
        const next = layout.textObject[index]
        return part.width === next.width && part.yPosition === next.yPosition && part.xPosition === next.xPosition
      })
      if (sameGeometry) {
        const changes = layout.textObject.filter((part, index) => part.content !== old[index].content)
        if (!changes.length) {
          lastPage = page
          return
        }
        // Keep native list focus on refresh. A grid page turn needs only one rebuild.
        if (page.items.length || changes.length === 1) {
          let patched = true
          for (const { containerID, containerName, content } of changes) {
            if (superseded()) return
            const update = new TextContainerUpgrade({ containerID, containerName, content })
            if (!await host.textContainerUpgrade(update).catch(() => false)) {
              patched = false
              break
            }
          }
          if (patched) {
            if (!superseded()) lastPage = page
            return
          }
        }
      }
    }
    if (superseded()) return
    await applyPage(host, layout)
    if (!superseded()) lastPage = page
  }

  async function flush() {
    if (!bridge || busy || !connected || !active || !latest || retry !== undefined) return
    busy = true
    const host = bridge
    const watchdog = window.setTimeout(() => status('G2 stalled · reopen in Even Hub', false), 15000)
    try {
      while (latest && connected && active) {
        const target = latest
        latest = undefined
        if (target.kind === 'list') {
          await sendMenu(host, target.page)
          if (!superseded()) status('G2 · menu', true)
          continue
        }
        const message = messageText(target.frame)
        if (message) {
          rebuild = false
          await applyPage(host, messageLayout(message.title, message.detail))
          if (!superseded()) status('G2 · sent', true)
          continue
        }
        if (rebuild || !onChart) {
          rebuild = false
          await applyPage(host, imageLayout)
        }
        if (superseded()) continue
        const encoded = await Promise.all(tiles.map(async part => {
          const tile = canvas(288, 144)
          tile.getContext('2d')!.drawImage(target.frame, part.xPosition!, part.yPosition!, 288, 144, 0, 0, 288, 144)
          return new Uint8Array(await (await png(tile)).arrayBuffer())
        }))
        for (let i = 0; i < tiles.length; i++) {
          if (superseded()) break
          const bytes = encoded[i]
          if (sameBytes(sent[i], bytes)) continue
          await sendImage(host, tiles[i], bytes)
          sent[i] = bytes
        }
        if (!superseded()) status('G2 · sent', true)
      }
    } catch {
      status('G2 · retrying', false)
      rebuild = created
      retry = window.setTimeout(() => {
        retry = undefined
        refresh()
      }, 4000)
    } finally {
      clearTimeout(watchdog)
      busy = false
      if (latest && connected && active) void flush()
    }
  }

  function refresh() {
    latest = current
    queueMicrotask(() => void flush())
  }

  function emitBack() {
    if (Date.now() - lastBack < 300) return
    lastBack = Date.now()
    gesture('back')
  }

  async function connect() {
    const host = await getBridge()
    bridge = host
    host.onDeviceStatusChanged(state => {
      if (state.connectType === DeviceConnectType.Connected) {
        if (!connected) {
          connected = true
          rebuild = created
          refresh()
        }
      } else if (state.connectType === DeviceConnectType.Disconnected ||
                 state.connectType === DeviceConnectType.ConnectionFailed) {
        connected = false
        gesture('cancel')
        status('G2 · disconnected', false)
      }
    })
    host.onEvenHubEvent(event => {
      if (event.listEvent) {
        const type = event.listEvent.eventType ?? Event.CLICK_EVENT
        if (type === Event.CLICK_EVENT) {
          gesture({ select: event.listEvent.currentSelectItemIndex ?? 0 })
        } else if (type === Event.DOUBLE_CLICK_EVENT) {
          emitBack()
        } else if (type === Event.LONG_PRESS_EVENT) {
          gesture('hold')
        }
        return
      }
      const input = event.sysEvent ?? event.textEvent
      if (!input) return
      switch (input.eventType ?? Event.CLICK_EVENT) {
        case Event.SCROLL_TOP_EVENT: gesture(-1); break
        case Event.SCROLL_BOTTOM_EVENT: gesture(1); break
        case Event.CLICK_EVENT: gesture('tap'); break
        case Event.LONG_PRESS_EVENT: gesture('hold'); break
        case Event.LONG_PRESS_RELEASE_EVENT: gesture('release'); break
        case Event.DOUBLE_CLICK_EVENT: emitBack(); break
        case Event.FOREGROUND_EXIT_EVENT:
        case Event.SYSTEM_EXIT_EVENT:
        case Event.ABNORMAL_EXIT_EVENT:
          active = false
          gesture('cancel')
          break
        case Event.FOREGROUND_ENTER_EVENT:
          active = true
          rebuild = created
          refresh()
          break
      }
    })
    refresh()
  }

  void connect().catch(() => status('G2 · reopen in Even Hub', false))

  return {
    get bridge() { return bridge },
    show(frame: HTMLCanvasElement) {
      current = { kind: 'image', frame }
      refresh()
    },
    showList(page: MenuPage) {
      current = { kind: 'list', page }
      refresh()
    }
  }
}
