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

const transportTimeout = 8000

async function boundedTransport<T>(call: Promise<T>, label: string, lateSettled?: () => void): Promise<T> {
  let timer: number | undefined
  let timedOut = false
  const timeoutError = Error(label + ' timed out')
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      timedOut = true
      reject(timeoutError)
    }, transportTimeout)
  })
  call.then(
    () => { if (timedOut) lateSettled?.() },
    () => { if (timedOut) lateSettled?.() }
  )
  try {
    return await Promise.race([call, timeout])
  } catch (error) {
    if (error === timeoutError) timedOut = true
    throw error
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
  }
}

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
  // False after a foreground exit, until an enter event or any input shows the page is in front.
  let foreground = true
  let created = false
  let rebuild = false
  let retry: number | undefined
  let lastBack = 0
  let lastPage: MenuPage | undefined
  let failures = 0
  let watchdog: number | undefined
  const sent: (Uint8Array | undefined)[] = [undefined, undefined, undefined, undefined]
  // PNG bytes are a pure function of frame pixels, and frames are never mutated after
  // being shown. Keep tiles per immutable canvas so returning to a cached frame does
  // not encode it again; the sent[] byte dedupe decides what the glasses still need.
  const encodedFrames = new WeakMap<HTMLCanvasElement, Uint8Array[]>()

  function sameBytes(a: Uint8Array | undefined, b: Uint8Array) {
    if (!a || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }

  async function applyPage(host: EvenAppBridge, config: object) {
    if (!created) {
      const result = await transport(
        host.createStartUpPageContainer(new CreateStartUpPageContainer(config)), 'createStartUpPageContainer')
      if (result !== StartUpPageCreateResult.success) throw Error('G2 setup failed')
      created = true
    } else {
      if (!await transport(host.rebuildPageContainer(new RebuildPageContainer(config)), 'rebuildPageContainer')) {
        throw Error('Rebuild failed')
      }
    }
    sent.fill(undefined)
    lastPage = undefined
    onChart = config === imageLayout
  }

  function superseded() {
    return !active || !connected || rebuild || !!latest
  }

  function lateTransportSettlement() {
    lastPage = undefined
    sent.fill(undefined)
    rebuild = created
    if (connected && active) refresh()
  }

  // The watchdog detects a flush with no progress. Every transport operation is already
  // bounded, so re-arming it as each operation starts keeps legitimate serialized work
  // (patch chains, four slow tile sends) from tripping it while a genuine standstill
  // (an encode that never resolves, a transport that escapes its bound) still will.
  function armWatchdog() {
    if (watchdog === undefined) return
    window.clearTimeout(watchdog)
    watchdog = window.setTimeout(() => status('G2 stalled · reopen in Even Hub', false), 17000)
  }

  function transport<T>(call: Promise<T>, label: string) {
    armWatchdog()
    return boundedTransport(call, label, lateTransportSettlement)
  }

  async function sendImage(host: EvenAppBridge, part: ImageContainerProperty, imageData: Uint8Array) {
    const result = await transport(host.updateImageRawData(new ImageRawDataUpdate({
      containerID: part.containerID, containerName: part.containerName, imageData
    })), 'updateImageRawData')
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
            if (!await transport(host.textContainerUpgrade(update), 'textContainerUpgrade').catch(() => false)) {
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
    watchdog = window.setTimeout(() => status('G2 stalled · reopen in Even Hub', false), 17000)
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
        let encodedTiles = encodedFrames.get(target.frame)
        if (!encodedTiles) {
          encodedTiles = await Promise.all(tiles.map(async part => {
            const tile = canvas(288, 144)
            tile.getContext('2d')!.drawImage(target.frame, part.xPosition!, part.yPosition!, 288, 144, 0, 0, 288, 144)
            return new Uint8Array(await (await png(tile)).arrayBuffer())
          }))
          encodedFrames.set(target.frame, encodedTiles)
        }
        for (let i = 0; i < tiles.length; i++) {
          if (superseded()) break
          const bytes = encodedTiles[i]
          if (sameBytes(sent[i], bytes)) continue
          await sendImage(host, tiles[i], bytes)
          sent[i] = bytes
        }
        if (!superseded()) status('G2 · sent', true)
      }
      failures = 0
    } catch {
      rebuild = created
      failures++
      // Off screen the host may reject every redraw. Input or an enter event starts them again.
      if (!foreground && failures >= 3) {
        status('G2 · paused', false)
        return
      }
      status('G2 · retrying', false)
      // The first retry is quick because most transport errors are momentary.
      // Consecutive failures fall back to the original spaced cadence.
      retry = window.setTimeout(() => {
        retry = undefined
        refresh()
      }, failures === 1 ? 1000 : 4000)
    } finally {
      window.clearTimeout(watchdog)
      watchdog = undefined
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
      const inputs = [event.sysEvent, event.textEvent].filter(input => input !== undefined)
      const types = inputs.map(input => input.eventType)
      if (types.includes(Event.SYSTEM_EXIT_EVENT) || types.includes(Event.ABNORMAL_EXIT_EVENT)) {
        active = false
        gesture('cancel')
        return
      }
      // Even's exit dialog and contextual menu send ENTER when they open and EXIT when they
      // close, with this page still mounted, so a foreground exit must not stop input.
      const entering = types.includes(Event.FOREGROUND_ENTER_EVENT)
      if (entering || types.includes(Event.FOREGROUND_EXIT_EVENT)) {
        foreground = entering
        if (entering) active = true
        else gesture('cancel')
        rebuild = created
        refresh()
        return
      }
      if (!active) return
      if (!foreground && (event.listEvent || inputs.length)) {
        foreground = true
        if (rebuild) refresh()
      }
      const allTypes = [event.listEvent?.eventType, ...types]
      if (allTypes.includes(Event.DOUBLE_CLICK_EVENT)) {
        emitBack()
        return
      }
      if (allTypes.includes(Event.LONG_PRESS_EVENT)) {
        gesture('hold')
        return
      }
      if (event.listEvent) {
        const type = event.listEvent.eventType ?? Event.CLICK_EVENT
        if (type === Event.CLICK_EVENT) {
          gesture({ select: event.listEvent.currentSelectItemIndex ?? 0 })
        }
        return
      }
      const input = inputs[0]
      if (!input) return
      switch (input.eventType ?? Event.CLICK_EVENT) {
        case Event.SCROLL_TOP_EVENT: gesture(-1); break
        case Event.SCROLL_BOTTOM_EVENT: gesture(1); break
        case Event.CLICK_EVENT: gesture('tap'); break
        case Event.LONG_PRESS_EVENT: gesture('hold'); break
        case Event.LONG_PRESS_RELEASE_EVENT: gesture('release'); break
        case Event.DOUBLE_CLICK_EVENT: emitBack(); break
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
