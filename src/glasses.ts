import {
  CreateStartUpPageContainer, DeviceConnectType, type EvenAppBridge,
  ImageContainerProperty, ImageRawDataUpdate, ImageRawDataUpdateResult,
  ListContainerProperty, ListItemContainerProperty,
  OsEventTypeList as Event, RebuildPageContainer, StartUpPageCreateResult,
  TextContainerProperty, waitForEvenAppBridge
} from '@evenrealities/even_hub_sdk'
import { canvas, png } from './display.ts'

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

function listLayout(title: string, items: string[], subtitle?: string) {
  const safeItems = items.slice(0, 20).map(item => item.slice(0, 60))
  const headerHeight = subtitle ? 82 : 42
  const content = subtitle ? title.slice(0, 48) + '\n' + subtitle.slice(0, 64) : title.slice(0, 48)
  return {
    containerTotalNum: 2,
    textObject: [new TextContainerProperty({
      containerID: 1, containerName: 'title', zOrderIndex: 1, content,
      xPosition: 0, yPosition: 0, width: 576, height: headerHeight, isEventCapture: 0
    })],
    listObject: [new ListContainerProperty({
      containerID: 2, containerName: 'menu', zOrderIndex: 2,
      xPosition: 0, yPosition: headerHeight + 2, width: 576, height: 288 - headerHeight - 2, isEventCapture: 1,
      itemContainer: new ListItemContainerProperty({
        itemCount: safeItems.length, itemWidth: 560, isItemSelectBorderEn: 1, itemName: safeItems
      })
    })]
  }
}

export type Action = 'tap' | 'back' | 'hold' | 'release' | 'cancel' | 1 | -1 | { select: number }
type Target = { kind: 'image', frame: HTMLCanvasElement } | { kind: 'list', title: string, items: string[], subtitle?: string }

export function glasses(status: (text: string, ready: boolean) => void, gesture: (action: Action) => void) {
  let bridge: EvenAppBridge | undefined
  let latest: Target | undefined
  let current: Target | undefined
  let layoutMode: 'none' | 'image' | 'list' = 'none'
  let busy = false
  let connected = true
  let active = true
  let created = false
  let rebuild = false
  let retry: number | undefined
  let lastBack = 0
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
          await applyPage(host, listLayout(target.title, target.items, target.subtitle))
          layoutMode = 'list'
          rebuild = false
          if (connected && active && !latest) status('G2 · menu', true)
          continue
        }
        if (!created || rebuild || layoutMode !== 'image') {
          await applyPage(host, imageLayout)
          layoutMode = 'image'
          rebuild = false
        }
        const encoded = await Promise.all(tiles.map(async part => {
          const tile = canvas(288, 144)
          tile.getContext('2d')!.drawImage(target.frame, part.xPosition!, part.yPosition!, 288, 144, 0, 0, 288, 144)
          return new Uint8Array(await (await png(tile)).arrayBuffer())
        }))
        for (let i = 0; i < tiles.length; i++) {
          if (!connected || !active || rebuild || latest) break
          const bytes = encoded[i]
          if (sameBytes(sent[i], bytes)) continue
          const part = tiles[i]
          const result = await host.updateImageRawData(new ImageRawDataUpdate({
            containerID: part.containerID, containerName: part.containerName, imageData: bytes
          }))
          if (result !== ImageRawDataUpdateResult.success) throw Error(result)
          sent[i] = bytes
        }
        if (connected && active && !rebuild && !latest) status('G2 · sent', true)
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
    void flush()
  }

  function emitBack() {
    if (Date.now() - lastBack < 300) return
    lastBack = Date.now()
    gesture('back')
  }

  async function connect() {
    const host = await waitForEvenAppBridge()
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
          refresh()
          break
      }
    })
    refresh()
  }

  if (document.body.dataset.role !== 'sender') {
    void connect().catch(() => status('G2 · reopen in Even Hub', false))
  }

  return {
    get bridge() { return bridge },
    show(frame: HTMLCanvasElement) {
      current = { kind: 'image', frame }
      refresh()
    },
    showList(title: string, items: string[], subtitle?: string) {
      current = { kind: 'list', title, items, subtitle }
      refresh()
    }
  }
}
