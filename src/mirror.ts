import { canvas, decode, mirrorFrame, png } from './display.ts'

type Render = (frame: HTMLCanvasElement, status: string) => void

export async function pair() {
  const urls: string[] = await (await fetch('./pair')).json()
  const select = document.querySelector<HTMLSelectElement>('#addresses')!
  const code = document.querySelector<HTMLCanvasElement>('#qr')!
  if (!urls.length) {
    code.hidden = true
    document.querySelector('#pairNote')!.textContent = 'Connect to Wi-Fi and restart Sightline to pair.'
    return
  }
  const QRCode = await import('qrcode')
  for (const url of urls) select.add(new Option(new URL(url).hostname, url))
  document.getElementById('wifi')!.hidden = urls.length < 2
  const draw = () => QRCode.toCanvas(code, select.value, { width: 370 })
  select.onchange = draw
  await draw()
}

export async function share(render: Render, ended: (error?: string) => void) {
  const focus = document.querySelector<HTMLSelectElement>('#focus')!
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  const stream = await navigator.mediaDevices.getDisplayMedia({
    audio: false, video: { displaySurface: 'browser', frameRate: 2 },
    selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude'
  } as DisplayMediaStreamOptions)
  const track = stream.getVideoTracks()[0]
  let stopped = false
  let timer: number
  let pending = Promise.resolve()

  function stop(error?: string) {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    stream.getTracks().forEach(t => t.stop())
    video.srcObject = null
    void pending.finally(() => fetch('./frame', { method: 'DELETE', keepalive: true })).catch(() => {})
    ended(error)
  }

  async function update() {
    if (stopped) return
    try {
      if (track.readyState !== 'live' || track.muted) throw Error('Capture interrupted')
      const frame = mirrorFrame(video, undefined, focus.value)
      const body = await png(frame)
      if (stopped) return
      render(frame, 'Sharing tab · every 2s')
      const res = await fetch('./frame', { method: 'POST', body, signal: AbortSignal.timeout(5000) })
      if (!res.ok) throw Error('Local server unavailable')
      if (!stopped) timer = window.setTimeout(() => { pending = update() }, 2000)
    } catch {
      stop('Sharing interrupted. Select the TradingView tab again.')
    }
  }

  track.onended = () => stop()
  if (track.getSettings().displaySurface !== 'browser') {
    stop('Choose a browser tab in Chrome or Edge.')
    return
  }
  video.srcObject = stream
  try {
    await video.play()
    pending = update()
  } catch {
    stop('Could not read that tab. Try sharing again.')
  }
  return stopped ? undefined : () => stop()
}

export function receive(render: Render, ended: () => void) {
  let revision = ''
  const connection = document.getElementById('connection')!
  async function poll() {
    try {
      const headers: Record<string, string> = revision ? { 'If-None-Match': revision } : {}
      const res = await fetch('./frame', { headers, cache: 'no-store', signal: AbortSignal.timeout(5000) })
      connection.hidden = res.ok || res.status === 304
      if (res.status === 304) return
      if (!res.ok) throw Error('Unavailable')
      if (res.status === 204) {
        if (revision) ended()
        revision = ''
        return
      }
      const image = await decode(await res.blob())
      const frame = canvas()
      frame.getContext('2d')!.drawImage(image, 0, 0)
      revision = res.headers.get('ETag') || 'active'
      render(frame, 'TradingView tab · local network')
    } catch {
      connection.hidden = false
      if (revision) ended()
      revision = ''
    } finally {
      window.setTimeout(poll, 1200)
    }
  }
  void poll()
}
