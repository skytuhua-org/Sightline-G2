import type { AudioInputSource, EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { matchMarketSpan } from './search.ts'
import { hasCryptoTerm, normalizeTicker } from './stocks.ts'

export interface VoiceHoldingDraft {
  symbol: string | undefined
  quantity: number | undefined
  price: number | undefined
}

const smallWords: Record<string, number> = {
  zero: 0, oh: 0, one: 1, a: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19
}
const tensWords: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90
}

function isNumberToken(word: string) {
  return word in smallWords || word in tensWords || word === 'hundred' || word === 'thousand' || word === 'point' || word === 'and'
}

// Convert spoken English number sequences ("four hundred twenty five point five") into decimal strings.
// A sequence with no single reading ("one thirty five fifty") becomes "?", so the app asks for it.
export function wordsToDigits(input: string): string {
  const rawTokens = input.replace(/([a-z])-([a-z])/gi, '$1 $2').split(/(\s+)/)
  const words = rawTokens.filter((_, idx) => idx % 2 === 0)
  const seps = rawTokens.filter((_, idx) => idx % 2 === 1)
  const out: string[] = []
  let i = 0

  while (i < words.length) {
    const clean = words[i].toLowerCase().replace(/[^a-z]/g, '')
    if (clean === 'a' && /^(hundred|thousand)\b/i.test(words[i + 1] ?? '')) {
      i++
      continue
    }
    if (!clean || clean === 'and' || clean === 'a' || !isNumberToken(clean) || clean === 'point') {
      out.push(words[i] + (seps[i] ?? ''))
      i++
      continue
    }
    let total = 0
    let current = 0
    let matched = false
    // The largest value the next word may add: "thirty five" is one number, "thirty five fifty" is not.
    let room = 100
    let ambiguous = false
    let j = i
    while (j < words.length) {
      const w = words[j].toLowerCase().replace(/[^a-z]/g, '')
      if (w in smallWords && w !== 'a') {
        // "One hundred oh five" is 105, but "one oh five" is not a sum.
        const zero = smallWords[w] === 0
        ambiguous ||= zero ? room < 100 : smallWords[w] >= room
        room = zero ? 10 : 0
        current += smallWords[w]
        matched = true
        j++
      } else if (w in tensWords) {
        ambiguous ||= tensWords[w] >= room
        room = 10
        current += tensWords[w]
        matched = true
        j++
      } else if (w === 'hundred') {
        ambiguous ||= matched && (!current || current >= 100 || (total > 0 && current > 9))
        matched = true
        current = (current || 1) * 100
        room = 100
        j++
      } else if (w === 'thousand') {
        ambiguous ||= matched && (!current || current >= 1000 || total > 0)
        matched = true
        total += (current || 1) * 1000
        current = 0
        room = 100
        j++
      } else if (w === 'and' && matched && room === 100 && /^[a-z]{2,}\b/i.test(words[j + 1] ?? '') &&
          isNumberToken(words[j + 1].toLowerCase().replace(/[^a-z]/g, ''))) {
        j++
      } else {
        break
      }
    }
    if (!matched) {
      out.push(words[i] + (seps[i] ?? ''))
      i++
      continue
    }
    let valueStr = String(total + current)
    if (j < words.length && words[j].toLowerCase().replace(/[^a-z]/g, '') === 'point') {
      let dec = ''
      let k = j + 1
      while (k < words.length) {
        const dw = words[k].toLowerCase().replace(/[^a-z]/g, '')
        if (dw in smallWords && dw !== 'a' && smallWords[dw] < 10) {
          dec += String(smallWords[dw])
          k++
        } else if (dw in tensWords && !dec) {
          const nextW = k + 1 < words.length ? words[k + 1].toLowerCase().replace(/[^a-z]/g, '') : ''
          const ones = nextW in smallWords && nextW !== 'a' && smallWords[nextW] < 10 ? smallWords[nextW] : 0
          dec += String(tensWords[dw] + ones)
          k += ones ? 2 : 1
          break
        } else {
          break
        }
      }
      if (dec) {
        valueStr += '.' + dec
        j = k
      }
    }
    const trailingPunct = words[j - 1].match(/[^a-zA-Z0-9]+$/)?.[0] ?? ''
    out.push((ambiguous ? '?' : valueStr) + trailingPunct + (seps[j - 1] ?? ''))
    i = j
  }
  return out.join('')
}

const holdingWords = new Set(('add buy bought get have own i my me it the a an of at for in is to and each per share shares sh shs ' +
  'unit units quantity qty number price cost paid average dollar dollars cent cents usd dozen half more another please ' +
  'stock stocks position portfolio holding holdings ok okay yes um uh').split(' '))

// Words that are neither numbers nor part of "10 shares at 135" are probably a stock this app does not know.
export function hasUnknownWords(text: string) {
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).some(word => !holdingWords.has(word) && !isNumberToken(word))
}

// Drop thousands separators, then keep other punctuation as ";" because it separates numbers.
function tidy(text: string) {
  return text
    .replace(/\b\d{1,2}:\d{2}\b/g, 'unclear') // "1:35" may be $1.35 or $135.
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/\s*¢/g, ' cents')
    .replace(/(^|[\s$])\.(?=\d)/g, (_, before) => before + '0.')
    .replace(/(thousand),/gi, '$1')
    .replace(/[,?!:;]|\.(?=\s|$)/g, ' ; ')
    .replace(/[\s;]+$/, '')
}

// Turn every number in the phrase into digits: "one hundred dollars and five cents" becomes "100.05".
function digitize(text: string) {
  const plain = tidy(text).replace(/\s+/g, ' ')
    .replace(/\b(?:per|a|each)(?: ;)* share\b(?! of\b)/gi, 'pershare')
    // In "quantity, 10" the comma belongs to the label.
    .replace(/\b(quantity|qty|shares?|shs?|units?|price|is|at)(?: ;)+/gi, '$1')
    // Decimals are read digit by digit, so "point oh five" must keep its zero.
    .replace(/\bpoint((?: (?:oh|zero|one|two|three|four|five|six|seven|eight|nine)\b)+)( \d(?![\d.]))?/gi,
      (_, spoken: string, last = '') => {
        const digits = spoken.trim().toLowerCase().split(' ').map(word => smallWords[word]).join('')
        return 'point ' + digits + (/^0+$/.test(digits) ? last.trim() : last)
      })
  return wordsToDigits(plain)
    .replace(/(^|[^\d.])(\d+) point (\d+)\b/gi, '$1$2.$3')
    .replace(/(^|[^\d.$])(\$?)(\d+)( dollars?)?( and)? (\d{1,2}) cents?\b/gi,
      (all, before, sign, whole, dollars, and, cents) =>
        sign || dollars || and ? before + (sign || dollars ? '$' : '') + whole + '.' + cents.padStart(2, '0') : all)
    .replace(/(^|\b(?:at|for|price|is|of) )(\d{1,2}) cents?\b/gi, (_, before, cents) => before + '0.' + cents.padStart(2, '0'))
    // "135 dollars" is a price wherever it is said, never a share count.
    .replace(/(^|[^\d.$])(\d+(?:\.\d+)?) dollars?\b/gi, (_, before, amount) => before + '$' + amount)
    // "135 per share" is a price too. In "price per share 135" the words add nothing.
    .replace(/\bpershare(?: ;)* (?=\$)/gi, '; ')
    // "10, per share 135" could go either way unless a "$" or "shares" settles it.
    .replace(/(^|[^\d.$])(\d+(?:\.\d+)?)(?: ;)+ pershare(?: ;)* (?=\d+(?:\.\d+)?(?![\d.]| (?:; )?(?:shares?|shs?|units?)\b))/gi, '$1$2 ? ')
    .replace(/(^|[^\d.$])\$?(\d+(?:\.\d+)?)(?: ;)* pershare\b(?! (?:price|cost|average))/gi, (_, before, amount) => before + '$' + amount + ' ;')
    .replace(/ ?\bpershare\b(?: ;)*/gi, '')
}

// A holding is saved from what was heard, so a number with anything left over is asked for, not guessed.
const leftoverNumber = new RegExp([
  '\\?',
  '\\b(?:point|cents?|hundred|thousand|million|billion|dozen|half|quarters?|thirds?|a dollar|unclear)\\b',
  '\\d[kmb]\\b',
  '\\d and \\$?\\d',
  '\\bdollars?(?: and)? \\$?\\d',
  '(?:@|\\$|\\b(?:at|for|price|is|of) )\\$?[\\d.]+ (?!\\d+(?:\\.\\d+)?(?: ;)? (?:shares?|shs?|units?)\\b)\\$?\\d'
].join('|'), 'i')
const splitQuantity = /\?(?: ;)? (?:shares?|shs?|units?)\b|[\d?](?: and| point)? \d+(?:\.\d+)?(?: ;)?\s*(?:shares?|shs?|units?)\b/i
const sharesAfterPrice = /(?:@|\$|\b(?:at|for|price|is|of) )\$?[\d.]+ \d+(?:\.\d+)?(?: ;)? (?:shares?|shs?|units?)\b/i

function numbersIn(text: string) {
  return text.match(/\d+(?:\.\d+)?/g) ?? []
}

export function parseSpokenNumber(raw: string): number | undefined {
  const digitized = digitize(raw)
  const numbers = numbersIn(digitized)
  if (numbers.length !== 1 || leftoverNumber.test(digitized)) return undefined
  const value = Number(numbers[0])
  return Number.isFinite(value) && value > 0 ? value : undefined
}

export function mentionsQuantity(text: string) {
  return /\b(?:shares?|shs?|units?|quantity|qty)\b/i.test(text.replace(/\b(?:per|a|each) share\b/gi, ''))
}

function extractFallbackSymbol(text: string): { symbol?: string, rest: string } {
  const tokens = text.trim().split(/\s+/)
  for (let i = 0; i < tokens.length; i++) {
    const clean = tokens[i].replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9.]+$/g, '')
    if (/^[A-Z]{2,5}(?:\.[A-Z])?$/.test(clean) &&
        !['ADD', 'BUY', 'AT', 'OF', 'FOR', 'USD', 'SHARES', 'SHARE', 'PRICE', 'QTY'].includes(clean)) {
      const symbol = normalizeTicker(clean)
      if (symbol) {
        return { symbol, rest: tokens.map((token, idx) => idx === i ? ';' : token).join(' ') }
      }
    }
  }
  return { rest: text }
}

export function parseVoiceHolding(transcript: string): VoiceHoldingDraft {
  const raw = tidy(transcript.trim())
  if (!raw || hasCryptoTerm(raw)) return { symbol: undefined, quantity: undefined, price: undefined }

  const span = matchMarketSpan(raw)
  let symbol = span?.symbol
  let remainder = span ? span.stripped : raw
  if (!symbol) {
    const fallback = extractFallbackSymbol(raw)
    symbol = fallback.symbol
    remainder = fallback.rest
  }

  const digitized = digitize(remainder)
  let quantity: number | undefined
  let price: number | undefined
  const consumed = new Set<number>()

  // Match explicit price patterns first ("at $135.50", "price 82.40", "$220.25", "for 450 dollars").
  const priceRegex = /(?:@|\b(?:at|for|price(?:\s+(?:of|is|at))?)\s*\$?|\$)(\d+(?:\.\d+)?)/gi
  let m: RegExpExecArray | null
  while ((m = priceRegex.exec(digitized)) !== null) {
    const val = Number(m[1])
    if (Number.isFinite(val) && val > 0 && price === undefined) {
      price = val
      const numStart = m.index + m[0].lastIndexOf(m[1])
      consumed.add(numStart)
    }
  }

  // Match explicit quantity patterns ("10 shares", "quantity 4", "qty 15").
  const qtyAfter = /(\d+(?:\.\d+)?)(?: ;)?\s*(?:shares?|shs?|units?)\b/gi
  while ((m = qtyAfter.exec(digitized)) !== null) {
    const val = Number(m[1])
    if (Number.isFinite(val) && val > 0 && quantity === undefined && !consumed.has(m.index)) {
      quantity = val
      consumed.add(m.index)
    }
  }
  const qtyBefore = /\b(?:quantity|qty|shares?)\s*(?:of|is)?\s*(\d+(?:\.\d+)?)/gi
  while ((m = qtyBefore.exec(digitized)) !== null) {
    const numStart = m.index + m[0].lastIndexOf(m[1])
    const val = Number(m[1])
    if (Number.isFinite(val) && val > 0 && quantity === undefined && !consumed.has(numStart)) {
      quantity = val
      consumed.add(numStart)
    }
  }

  // Assign any remaining positive numbers in natural order (quantity first, then price).
  const bareRegex = /\b\d+(?:\.\d+)?\b/g
  const leftovers: number[] = []
  while ((m = bareRegex.exec(digitized)) !== null) {
    if (consumed.has(m.index)) continue
    const val = Number(m[0])
    if (Number.isFinite(val) && val > 0) leftovers.push(val)
  }

  for (const val of leftovers) {
    if (quantity === undefined) quantity = val
    else if (price === undefined) price = val
  }

  if (splitQuantity.test(digitized) && !sharesAfterPrice.test(digitized)) quantity = undefined
  if (leftoverNumber.test(digitized) || numbersIn(digitized).length > 2) {
    price = undefined
    if (!mentionsQuantity(digitized)) quantity = undefined
  }
  return { symbol, quantity, price }
}

export function deepgramListenUrl(pcm: boolean) {
  const url = new URL('wss://api.deepgram.com/v1/listen')
  url.searchParams.set('model', 'nova-3')
  url.searchParams.set('language', 'en')
  url.searchParams.set('smart_format', 'true')
  url.searchParams.set('numerals', 'true')
  if (pcm) {
    url.searchParams.set('encoding', 'linear16')
    url.searchParams.set('sample_rate', '16000')
    url.searchParams.set('channels', '1')
  }
  return url.toString()
}

let apiKey = ''
let activeCancel: (() => void) | undefined
const maxClipBytes = 320_000
const maxCaptureMs = 8_000

// Opening the microphone is asynchronous, so a capture can be stopped or replaced before it is ready.
let captureStops = 0
let latestCapture = 0

export function stopVoice() {
  captureStops++
  activeCancel?.()
  activeCancel = undefined
}

export function setVoiceKey(value: string) {
  stopVoice()
  apiKey = value.trim()
}

export function voiceEnabled() {
  return !!apiKey
}

export interface VoiceCaptureOptions {
  bridge?: Pick<EvenAppBridge, 'audioControl' | 'onEvenHubEvent'>
  source?: 'glasses' | 'phone' | 'auto'
  onInterim?: (transcript: string) => void
  onAutoFinish?: (transcriptPromise: Promise<string>) => void
  onCancel?: () => void
}

export interface VoiceCaptureSession {
  finish: () => Promise<string>
  cancel: () => void
}

// A host that never answers must not leave the button waiting for good.
function openMicrophone(bridge: NonNullable<VoiceCaptureOptions['bridge']>, source: AudioInputSource) {
  return new Promise<boolean>((resolve, reject) => {
    let late = false
    const timer = setTimeout(() => {
      late = true
      reject(Error('The microphone did not respond. Try again.'))
    }, maxCaptureMs)
    bridge.audioControl(true, source).then(opened => {
      if (late && opened && !latestCapture) void bridge.audioControl(false).catch(() => false)
      resolve(opened)
    }, reject).finally(() => clearTimeout(timer))
  })
}

export async function startVoiceCapture(options: VoiceCaptureOptions = {}): Promise<VoiceCaptureSession> {
  if (!apiKey) throw Error('Enter your Deepgram API key first.')
  stopVoice()
  const capture = latestCapture = captureStops

  const mode = options.source ?? 'auto'
  const useBridgePcm = !!options.bridge && (
    mode === 'glasses' ||
    mode === 'auto' ||
    !globalThis.navigator?.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === 'undefined'
  )

  let releaseMic: () => Promise<void> = async () => {}
  const pendingChunks: (Uint8Array | Blob)[] = []
  let totalBytes = 0
  let closed = false
  let cancelled = false
  let socket: WebSocket | undefined

  function pushAudio(chunk: Uint8Array | Blob, byteLength: number) {
    if (closed || cancelled || byteLength <= 0) return
    if (totalBytes + byteLength > maxClipBytes) return
    totalBytes += byteLength
    if (socket?.readyState === 1) socket.send(chunk)
    else pendingChunks.push(chunk)
  }

  if (useBridgePcm) {
    const bridge = options.bridge!
    let inputSource = (mode === 'phone' ? 'phone' : 'glasses') as AudioInputSource
    const unsubscribe = bridge.onEvenHubEvent(event => {
      const audio = event.audioEvent
      if (!audio?.audioPcm?.byteLength) return
      if (audio.source !== undefined && audio.source !== inputSource) return
      pushAudio(audio.audioPcm, audio.audioPcm.byteLength)
    })
    try {
      let opened = await openMicrophone(bridge, inputSource)
      if (!opened && mode === 'auto' && capture === captureStops) {
        inputSource = 'phone' as AudioInputSource
        opened = await openMicrophone(bridge, inputSource)
      }
      if (!opened && capture === captureStops) throw Error('Microphone unavailable. Check Even Hub microphone permission.')
    } catch (error) {
      unsubscribe()
      if (capture === latestCapture) latestCapture = 0
      throw error
    }
    releaseMic = async () => {
      unsubscribe()
      // A newer capture now owns the one microphone switch.
      if (latestCapture && capture !== latestCapture) return
      latestCapture = 0
      void bridge.audioControl(false).catch(() => false)
    }
  } else {
    if (!globalThis.navigator?.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw Error('Microphone is not available in this browser.')
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const stopTracks = () => stream.getTracks().forEach(track => track.stop())
    try {
      const recorder = new MediaRecorder(stream)
      recorder.ondataavailable = event => {
        if (event.data.size > 0) pushAudio(event.data, event.data.size)
      }
      recorder.start(200)
      releaseMic = async () => {
        if (recorder.state !== 'inactive') {
          await new Promise<void>(resolve => {
            recorder.addEventListener('stop', () => resolve(), { once: true })
            recorder.stop()
          })
        }
        stopTracks()
      }
    } catch (error) {
      stopTracks()
      throw error
    }
  }

  if (capture !== captureStops) {
    await releaseMic()
    throw Error('Voice input cancelled.')
  }

  let opened = false
  let ending = false
  const finals: string[] = []
  let latestInterim = ''
  let finishPromise: Promise<string> | undefined

  try {
    socket = new WebSocket(deepgramListenUrl(useBridgePcm), ['token', apiKey])
  } catch (error) {
    await releaseMic()
    throw Error(error instanceof Error ? error.message : 'Could not connect to Deepgram.')
  }

  let resolveClose!: () => void
  let rejectClose!: (reason: Error) => void
  const socketDone = new Promise<void>((resolve, reject) => {
    resolveClose = resolve
    rejectClose = reject
  })
  // Prevent unhandled rejection if socket errors before finish() awaits socketDone.
  socketDone.catch(() => {})

  socket.onopen = () => {
    if (cancelled) {
      socket?.close()
      return
    }
    opened = true
    flushAudio()
  }

  function flushAudio() {
    while (pendingChunks.length && socket?.readyState === 1) socket.send(pendingChunks.shift()!)
    if (ending && socket?.readyState === 1) socket.send(JSON.stringify({ type: 'CloseStream' }))
  }

  socket.onmessage = event => {
    if (cancelled) return
    try {
      const msg = JSON.parse(typeof event.data === 'string' ? event.data : '')
      const transcript = msg?.channel?.alternatives?.[0]?.transcript?.trim()
      if (typeof transcript === 'string' && transcript) {
        if (msg.is_final) {
          finals.push(transcript)
          latestInterim = ''
        } else {
          latestInterim = transcript
        }
        options.onInterim?.([...finals, latestInterim].filter(Boolean).join(' '))
      }
    } catch {}
  }

  socket.onerror = () => {
    if (!opened) rejectClose(Error('Deepgram rejected the connection. Check your Deepgram API key and credit.'))
  }

  socket.onclose = event => {
    if (!opened && !cancelled) {
      rejectClose(Error(event?.code === 1008 || event?.code === 1006
        ? 'Deepgram rejected the connection. Check your Deepgram API key and credit.'
        : 'Deepgram connection closed before audio could be sent.'))
      return
    }
    if (!ending && !cancelled) rejectClose(Error('The voice connection was lost. Try again.'))
    resolveClose()
  }

  const autoTimer = setTimeout(() => {
    if (!closed && !cancelled) {
      const p = finish()
      options.onAutoFinish?.(p)
    }
  }, maxCaptureMs)

  async function finish(): Promise<string> {
    if (finishPromise) return finishPromise
    clearTimeout(autoTimer)
    if (activeCancel === cancel) activeCancel = undefined
    finishPromise = (async () => {
      try {
        await releaseMic() // The recorder hands over its last piece of audio here.
        closed = true
        if (cancelled) throw Error('Voice input cancelled.')
        if (!totalBytes) {
          socket?.close()
          throw Error('No audio captured. Speak clearly and try again.')
        }
        // A socket that is still connecting flushes and ends the stream when it opens.
        ending = true
        flushAudio()
        let timeoutId: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            socketDone,
            new Promise<void>((_, reject) => {
              timeoutId = setTimeout(() => reject(Error('Deepgram timed out.')), 4500)
            })
          ])
        } finally {
          if (timeoutId !== undefined) clearTimeout(timeoutId)
        }
        const text = [...finals, latestInterim].filter(Boolean).join(' ').trim()
        if (!text) throw Error('No speech detected. Try again.')
        return text
      } finally {
        try { socket?.close() } catch {}
      }
    })()
    return finishPromise
  }

  function cancel() {
    if (cancelled) return
    cancelled = true
    closed = true
    clearTimeout(autoTimer)
    if (activeCancel === cancel) activeCancel = undefined
    void releaseMic()
    try { socket?.close() } catch {}
    resolveClose()
    options.onCancel?.()
  }

  activeCancel = cancel
  return { finish, cancel }
}
