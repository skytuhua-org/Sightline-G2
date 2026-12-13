import {
  CreateStartUpPageContainer, DeviceConnectType, type EvenAppBridge,
  ImageContainerProperty, ImageRawDataUpdate, ImageRawDataUpdateResult,
  OsEventTypeList as Event, RebuildPageContainer, StartUpPageCreateResult,
  TextContainerProperty, waitForEvenAppBridge
} from '@evenrealities/even_hub_sdk'
import { canvas, png } from './display.ts'

const tiles = Array.from({ length: 4 }, (_, index) => new ImageContainerProperty({
  containerID: index + 2, containerName: 'chart' + index, zOrderIndex: index + 2,
  width: 288, height: 144, xPosition: index % 2 * 288, yPosition: Math.floor(index / 2) * 144
}))

const layout = {
  containerTotalNum: 5, imageObject: tiles,
  textObject: [new TextContainerProperty({
    containerID: 1, containerName: 'touch', zOrderIndex: 1, content: ' ',
    xPosition: 0, yPosition: 0, width: 576, height: 288, isEventCapture: 1
  })]
}

type Action = 'tap' | 'back' | 'hold' | 'release' | 'cancel' | 1 | -1

export function glasses(status: (text: string, ready: boolean) => void, gesture: (action: Action) => void) {
  let bridge: EvenAppBridge | undefined
  let latest: HTMLCanvasElement | undefined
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

  // Drain a single latest-frame slot. Finish each set of tiles before starting the next.
  async function flush() {
    if (!bridge || busy || !connected || !active || !latest || retry !== undefined) return
    busy = true
    const host = bridge
    const watchdog = window.setTimeout(() => status('G2 stalled · reopen in Even Hub', false), 15000)
    try {
      if (!created) {
        const result = await host.createStartUpPageContainer(new CreateStartUpPageContainer(layout))
        if (result !== StartUpPageCreateResult.success) throw Error('G2 setup failed')
        created = true
      } else if (rebuild) {
        if (!await host.rebuildPageContainer(new RebuildPageContainer(layout))) throw Error('Rebuild failed')
        sent.fill(undefined)
      }
      rebuild = false
      const tile = canvas(288, 144)
      const context = tile.getContext('2d')!
      while (latest && connected && active && !rebuild) {
        const frame = latest
        latest = undefined
        for (let i = 0; i < tiles.length; i++) {
          // Preempt remaining tiles if a newer frame arrived (e.g. rapid swiping).
          if (!connected || !active || rebuild || latest) break
          const part = tiles[i]
          context.drawImage(frame, part.xPosition!, part.yPosition!, 288, 144, 0, 0, 288, 144)
          const bytes = new Uint8Array(await (await png(tile)).arrayBuffer())
          if (sameBytes(sent[i], bytes)) continue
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
      if (latest && connected && active && rebuild) void flush()
    }
  }

  let current: HTMLCanvasElement | undefined
  function refresh() {
    latest = current
    void flush()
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
      const input = event.sysEvent ?? event.textEvent
      if (!input) return
      // Protobuf omits default enum ordinal 0 (CLICK_EVENT) on both sysEvent and textEvent.
      switch (input.eventType ?? Event.CLICK_EVENT) {
        case Event.SCROLL_TOP_EVENT: gesture(-1); break
        case Event.SCROLL_BOTTOM_EVENT: gesture(1); break
        case Event.CLICK_EVENT: gesture('tap'); break
        case Event.LONG_PRESS_EVENT: gesture('hold'); break
        case Event.LONG_PRESS_RELEASE_EVENT: gesture('release'); break
        case Event.DOUBLE_CLICK_EVENT:
          // Some hosts emit both sysEvent and textEvent for one double-tap.
          if (Date.now() - lastBack < 300) break
          lastBack = Date.now()
          gesture('back')
          break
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
      current = frame
      refresh()
    }
  }
}
