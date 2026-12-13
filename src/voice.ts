import { AudioInputSource, type EvenAppBridge } from '@evenrealities/even_hub_sdk'

type Capture = {
  close: () => Promise<Blob>
}

async function captureGlasses(bridge: EvenAppBridge): Promise<Capture> {
  const samples = new Uint8Array(6 * 32000)
  let size = 0
  const unsubscribe = bridge.onEvenHubEvent(({ audioEvent }) => {
    if (!audioEvent || audioEvent.source !== AudioInputSource.Glasses) return
    const part = audioEvent.audioPcm.subarray(0, samples.length - size)
    samples.set(part, size)
    size += part.length
  })
  try {
    if (!await bridge.audioControl(true, AudioInputSource.Glasses)) {
      throw Error('Check the G2 connection and microphone permission.')
    }
  } catch (error) {
    unsubscribe()
    throw error
  }
  return {
    async close() {
      unsubscribe()
      await bridge.audioControl(false)
      return new Blob([samples.subarray(0, size)], { type: 'audio/pcm' })
    }
  }
}

async function captureDesktop(): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const release = () => stream.getTracks().forEach(track => track.stop())
  try {
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64000 })
    const chunks: Blob[] = []
    const clip = new Promise<Blob>(resolve => {
      recorder.ondataavailable = event => chunks.push(event.data)
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }))
    })
    recorder.start()
    return {
      async close() {
        if (recorder.state !== 'inactive') recorder.stop()
        release()
        return clip
      }
    }
  } catch (error) {
    release()
    throw error
  }
}

export function voiceSearch(getBridge: () => EvenAppBridge | undefined, search: (text: string) => void) {
  const button = document.querySelector<HTMLButtonElement>('#speak')!
  const hint = document.getElementById('voiceHint')!
  const status = document.getElementById('voiceStatus')!
  const desktop = document.body.dataset.role === 'sender'
  const enabled = document.body.dataset.voice === 'true'
  button.hidden = !enabled
  if (enabled) {
    const trigger = desktop ? 'Select Speak' : 'Hold the G2 temple or tap Speak'
    hint.textContent = trigger + ' and say “Show Tesla”. Deepgram transcribes up to 6 seconds.'
  } else {
    hint.textContent = desktop ? 'Set DEEPGRAM_API_KEY before launching to enable voice search.'
      : 'Tap the search box and use iPhone dictation, then tap Search.'
  }

  let session: AbortController | undefined
  let recording: Promise<Capture> | undefined
  let timer: number

  async function finish() {
    if (!recording || !session) return
    const pending = recording
    const current = session
    recording = undefined
    clearTimeout(timer)
    button.disabled = true
    button.textContent = 'Speak'
    if (!current.signal.aborted) status.textContent = 'Recognizing…'
    try {
      const clip = await (await pending).close()
      if (current.signal.aborted) return
      if (!clip.size) throw Error('No audio received. Hold longer and try again.')
      timer = window.setTimeout(() => current.abort(), 14000)
      const response = await fetch('./speech', {
        method: 'POST', headers: { 'X-Sightline': 'voice' },
        body: clip, signal: current.signal
      })
      const text = await response.text()
      if (current.signal.aborted) return
      if (!response.ok) throw Error(text || 'Check the connection and scan the new QR code.')
      search(text)
    } catch (error) {
      if (!current.signal.aborted) {
        status.textContent = error instanceof Error ? error.message : 'Check microphone access.'
      } else if (status.textContent === 'Recognizing…') {
        status.textContent = 'Voice search timed out.'
      }
    } finally {
      clearTimeout(timer)
      button.disabled = false
      session = undefined
    }
  }

  function start() {
    if (!enabled || session) return
    const bridge = getBridge()
    if (!desktop && !bridge) {
      status.textContent = 'Connect your G2 in Even Hub or use keyboard dictation.'
      return
    }
    session = new AbortController()
    status.textContent = 'Starting microphone…'
    button.textContent = 'Done'
    recording = bridge ? captureGlasses(bridge) : captureDesktop()
    timer = window.setTimeout(finish, 6000)
    recording.then(() => {
      if (recording) status.textContent = 'Listening…'
    }, finish)
  }

  function cancel() {
    if (!session) return
    session.abort()
    status.textContent = ''
    void finish()
  }
  button.onclick = () => recording ? finish() : start()
  window.addEventListener('pagehide', cancel)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel()
  })
  return { start, finish, cancel }
}
