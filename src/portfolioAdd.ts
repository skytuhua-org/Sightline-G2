import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { bindStockAutocomplete } from './autocomplete.ts'
import type { HoldingInput } from './holdingEntry.ts'
import { findMarket, typedSymbol } from './search.ts'
import { fetchStockQuote, lookupStockEntry, normalizeTicker } from './stocks.ts'
import {
  hasUnknownWords, mentionsQuantity, parseSpokenNumber, parseVoiceHolding, setVoiceKey,
  startVoiceCapture, stopVoice, voiceEnabled, type VoiceCaptureSession
} from './voice.ts'

export interface PortfolioAddOptions {
  getBridge: () => EvenAppBridge | undefined
  getFlexToken: () => string
  getFinnhubKey: () => string
  onAddHolding: (input: HoldingInput) => void
  onVoiceStateChange?: () => void
}

export function mountPortfolioAdd(options: PortfolioAddOptions) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null
  const addDetails = get<HTMLDetailsElement>('addPosition')
  const symbolInput = get<HTMLInputElement>('holdingSymbol')
  const suggestions = get('holdingSuggestions')
  const qtyInput = get<HTMLInputElement>('holdingQuantity')
  const priceInput = get<HTMLInputElement>('holdingPrice')
  const submitBtn = get<HTMLButtonElement>('submitHolding')
  const voiceHoldingBtn = get<HTMLButtonElement>('voiceHolding')
  const holdingStatus = get('holdingStatus')

  const voiceDetails = get<HTMLDetailsElement>('voice')
  const voiceKeyInput = get<HTMLInputElement>('voiceKey')
  const connectVoiceBtn = get<HTMLButtonElement>('connectVoice')
  const stopVoiceBtn = get<HTMLButtonElement>('stopVoiceKey')
  const voiceKeyStatus = get('voiceKeyStatus')

  if (!addDetails || !symbolInput || !suggestions || !qtyInput || !priceInput || !submitBtn ||
      !voiceHoldingBtn || !holdingStatus || !voiceDetails || !voiceKeyInput || !connectVoiceBtn ||
      !stopVoiceBtn || !voiceKeyStatus) {
    return {
      promptForVoiceKey() {},
      prefill() {},
      cancelActiveVoice() { stopVoice() }
    }
  }

  function configureVoice(raw: string) {
    setVoiceKey(raw)
    voiceKeyInput!.value = ''
    const active = voiceEnabled()
    stopVoiceBtn!.hidden = !active
    connectVoiceBtn!.textContent = active ? 'Replace key' : 'Enable voice'
    voiceKeyStatus!.hidden = !active
    voiceKeyStatus!.textContent = active ? 'Voice ready on phone and G2 (Deepgram · memory only).' : ''
    options.onVoiceStateChange?.()
  }

  connectVoiceBtn.onclick = () => {
    const candidate = voiceKeyInput.value.trim()
    if (!candidate) return voiceKeyInput.focus()
    if (candidate === options.getFlexToken().trim() || candidate === options.getFinnhubKey()) {
      voiceKeyStatus.hidden = false
      voiceKeyStatus.textContent = 'Enter your Deepgram API key, not your IBKR or Finnhub token.'
      return voiceKeyInput.focus()
    }
    configureVoice(candidate)
  }

  stopVoiceBtn.onclick = () => {
    configureVoice('')
  }

  window.addEventListener('pagehide', () => configureVoice(''))

  function promptForVoiceKey() {
    voiceDetails!.open = true
    voiceKeyStatus!.hidden = false
    voiceKeyStatus!.textContent = 'Enter a free Deepgram API key ($200 credit at console.deepgram.com) to use voice.'
    voiceKeyInput!.focus()
  }

  // A price filled in from a chart belongs to that stock only.
  let filled = { symbol: '', price: '' }
  function dropOtherPrice(symbol: string) {
    if (filled.symbol && filled.symbol !== symbol && priceInput!.value === filled.price) priceInput!.value = ''
  }

  function forgetFilled() { filled = { symbol: '', price: '' } }
  priceInput.addEventListener('input', forgetFilled)

  const autocomplete = bindStockAutocomplete(symbolInput, suggestions, entry => {
    symbolInput.value = entry.symbol
    dropOtherPrice(entry.symbol)
    holdingStatus.textContent = ''
    qtyInput.focus()
  })

  let submitting = false
  async function resolveAndSubmit() {
    // A second tap while a ticker is being verified must not add the shares twice.
    if (submitting) return false
    submitting = true
    try {
      return await submit()
    } catch (error) {
      holdingStatus!.textContent = error instanceof Error ? error.message : 'Could not add this position.'
      return false
    } finally {
      submitting = false
    }
  }

  async function submit() {
    const rawSym = symbolInput!.value.trim()
    let symbol = findMarket(rawSym) ?? normalizeTicker(rawSym)
    if (!symbol) {
      holdingStatus!.textContent = 'Enter a valid US stock or ETF, such as “PLTR” or “Apple”.'
      symbolInput!.focus()
      return false
    }
    const qty = Number(qtyInput!.value)
    if (!Number.isFinite(qty) || qty <= 0) {
      holdingStatus!.textContent = `Enter a positive share quantity for ${symbol}.`
      qtyInput!.focus()
      return false
    }
    dropOtherPrice(symbol)
    const price = Number(priceInput!.value)
    if (!Number.isFinite(price) || price <= 0) {
      holdingStatus!.textContent = `Enter a positive USD price for ${symbol}.`
      priceInput!.focus()
      return false
    }
    let name = lookupStockEntry(symbol)?.name
    if (!name) {
      holdingStatus!.textContent = `Verifying ${symbol}…`
      try {
        const verified = await fetchStockQuote(symbol)
        symbol = verified.symbol
      } catch (error) {
        holdingStatus!.textContent = error instanceof Error ? error.message : `Could not verify ${symbol}.`
        return false
      }
    }
    options.onAddHolding({ symbol, name, quantity: qty, price })
    symbolInput!.value = ''
    qtyInput!.value = ''
    priceInput!.value = ''
    forgetFilled()
    autocomplete.hide()
    holdingStatus!.textContent = `Added ${qty} ${symbol} at $${price.toFixed(2)}.`
    return true
  }

  submitBtn.onclick = () => { void resolveAndSubmit() }
  for (const field of [symbolInput, qtyInput, priceInput]) {
    field.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault()
        if (field === symbolInput) {
          symbolInput.value = typedSymbol(symbolInput.value, autocomplete.firstMatch()) ?? symbolInput.value
          autocomplete.hide()
          if (!qtyInput.value) return qtyInput.focus()
        }
        void resolveAndSubmit()
      }
    })
  }

  let activeVoice: VoiceCaptureSession | undefined
  let visit = 0

  async function applySpokenHolding(transcript: string) {
    const parsed = parseVoiceHolding(transcript)
    if (parsed.symbol) {
      symbolInput!.value = parsed.symbol
      dropOtherPrice(parsed.symbol)
    } else if (symbolInput!.value.trim() && hasUnknownWords(transcript)) {
      holdingStatus!.textContent = `Heard “${transcript}” · Stock not recognized. Type its name or ticker.`
      symbolInput!.focus()
      return
    }

    const hadQty = qtyInput!.value.trim() !== ''
    const hadPrice = priceInput!.value.trim() !== ''

    if (parsed.quantity !== undefined && parsed.price !== undefined) {
      qtyInput!.value = String(parsed.quantity)
      priceInput!.value = String(parsed.price)
    } else if (parsed.price !== undefined && !parsed.symbol && hadQty && !hadPrice) {
      priceInput!.value = String(parsed.price)
    } else if (parsed.quantity !== undefined && !parsed.symbol && hadQty && !hadPrice && !mentionsQuantity(transcript)) {
      // Single bare number spoken when only price was still missing -> fill price!
      priceInput!.value = String(parsed.quantity)
    } else {
      if (parsed.quantity !== undefined) qtyInput!.value = String(parsed.quantity)
      if (parsed.price !== undefined) priceInput!.value = String(parsed.price)
      if (parsed.quantity === undefined && parsed.price === undefined && !parsed.symbol) {
        const singleNum = parseSpokenNumber(transcript)
        if (singleNum !== undefined) {
          if (!hadQty) qtyInput!.value = String(singleNum)
          else if (!hadPrice) priceInput!.value = String(singleNum)
        }
      }
    }

    const symNow = findMarket(symbolInput!.value) ?? normalizeTicker(symbolInput!.value)
    if (symNow) symbolInput!.value = symNow
    const qtyNow = Number(qtyInput!.value)
    const priceNow = Number(priceInput!.value)

    if (symNow && Number.isFinite(qtyNow) && qtyNow > 0 && Number.isFinite(priceNow) && priceNow > 0) {
      await resolveAndSubmit()
      return
    }
    if (!symNow) {
      holdingStatus!.textContent = `Heard “${transcript}” · Say or type the stock name or ticker.`
      symbolInput!.focus()
    } else if (!(Number.isFinite(qtyNow) && qtyNow > 0) && !(Number.isFinite(priceNow) && priceNow > 0)) {
      holdingStatus!.textContent = `${symNow} selected · Tap Speak (or type) quantity and price, e.g. “10 at 135.50”.`
      qtyInput!.focus()
    } else if (!(Number.isFinite(qtyNow) && qtyNow > 0)) {
      holdingStatus!.textContent = `${symNow} @ $${priceNow} · Tap Speak or type share quantity.`
      qtyInput!.focus()
    } else {
      holdingStatus!.textContent = `${symNow} · ${qtyNow} shares · Tap Speak or type USD price.`
      priceInput!.focus()
    }
  }

  function resetVoice() {
    activeVoice = undefined
    voiceHoldingBtn!.textContent = 'Speak stock, shares & price'
    if (/^(Listening|Hearing)/.test(holdingStatus!.textContent ?? '')) holdingStatus!.textContent = ''
  }

  voiceHoldingBtn.onclick = async () => {
    const started = visit
    if (activeVoice) {
      const pending = activeVoice
      activeVoice = undefined
      voiceHoldingBtn.disabled = true
      voiceHoldingBtn.textContent = 'Speak stock, shares & price'
      holdingStatus.textContent = 'Recognizing…'
      try {
        const transcript = await pending.finish()
        if (started === visit) await applySpokenHolding(transcript)
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Check microphone access.'
        holdingStatus.textContent = /cancelled/i.test(msg) ? '' : msg
      } finally {
        voiceHoldingBtn.disabled = false
      }
      return
    }
    if (!voiceEnabled()) {
      promptForVoiceKey()
      return
    }
    try {
      addDetails.open = true
      voiceHoldingBtn.disabled = true
      voiceHoldingBtn.textContent = 'Done speaking'
      holdingStatus.textContent = !symbolInput.value.trim()
        ? 'Listening… say e.g. “Add 10 shares of NVDA at 135.50”, then tap Done.'
        : 'Listening… say the remaining shares and price, then tap Done.'
      activeVoice = await startVoiceCapture({
        bridge: options.getBridge(),
        source: 'auto',
        onInterim: text => { holdingStatus.textContent = 'Hearing: “' + text + '”' },
        onCancel: resetVoice,
        onAutoFinish: async promise => {
          activeVoice = undefined
          voiceHoldingBtn.textContent = 'Speak stock, shares & price'
          try {
            const transcript = await promise
            if (started === visit) await applySpokenHolding(transcript)
          } catch (error) {
            const msg = error instanceof Error ? error.message : 'Voice input failed.'
            if (!/cancelled/i.test(msg)) holdingStatus.textContent = msg
          }
        }
      })
    } catch (error) {
      resetVoice()
      const msg = error instanceof Error ? error.message : 'Check microphone access.'
      if (!/cancelled/i.test(msg)) holdingStatus.textContent = msg
    } finally {
      voiceHoldingBtn.disabled = false
    }
  }

  return {
    promptForVoiceKey,
    prefill(symbol: string, latestPrice?: number) {
      addDetails.open = true
      if (symbolInput.value.trim().toUpperCase() !== symbol) priceInput.value = ''
      symbolInput.value = symbol
      if (latestPrice !== undefined && Number.isFinite(latestPrice) && latestPrice > 0 && !priceInput.value) {
        priceInput.value = String(Number(latestPrice.toFixed(latestPrice >= 1 ? 2 : 4)))
        filled = { symbol, price: priceInput.value }
      }
      holdingStatus.textContent = `Enter share quantity for ${symbol} (or tap Speak).`
      qtyInput.focus()
    },
    cancelActiveVoice() {
      visit++
      activeVoice?.cancel()
    }
  }
}
