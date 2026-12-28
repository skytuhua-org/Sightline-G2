import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { Choice, Panel } from './menu.ts'
import { findMarket } from './search.ts'
import { fetchStockQuote, lookupStockEntry, normalizeTicker } from './stocks.ts'
import { hasUnknownWords, mentionsQuantity, parseVoiceHolding, startVoiceCapture, stopVoice, type VoiceHoldingDraft } from './voice.ts'

export interface G2VoiceDeps {
  getBridge: () => EvenAppBridge | undefined
  openMenu: (panel: Panel, choices: Choice[], onBack: () => void) => void
  goBack: () => void
  onSelectSymbol: (symbol: string) => void
  onAddFavorite: (symbol: string) => void
  onAddHolding: (entry: { symbol: string, name?: string, quantity: number, price: number }) => void
}

async function resolveSpokenSymbol(raw: string): Promise<{ symbol: string, name?: string }> {
  const matched = findMarket(raw)
  if (matched) return { symbol: matched, name: lookupStockEntry(matched)?.name }
  const candidate = normalizeTicker(raw)
  if (!candidate) throw Error('Say one US stock or ETF, like “Palantir” or “NVDA”.')
  const known = lookupStockEntry(candidate)
  if (known) return { symbol: known.symbol, name: known.name }
  const verified = await fetchStockQuote(candidate)
  return { symbol: verified.symbol }
}

export function createG2VoiceFlows(deps: G2VoiceDeps) {
  let run = 0
  let listening = false

  function stop() {
    stopVoice()
    listening = false
    run++
  }

  function cancelAndBack() {
    stop()
    deps.goBack()
  }

  // The host or phone cut the capture short, so do not leave a dead Listening screen behind.
  function interrupt() {
    if (listening) cancelAndBack()
    else stopVoice()
  }

  async function listenWithMenu(label: string, promptRow: string, onTranscript: (text: string, cancelled: () => boolean) => Promise<void>) {
    stop()
    listening = true
    const id = run
    const bridge = deps.getBridge()
    let finishing = false

    async function handleResult(promise: Promise<string>) {
      if (finishing) return
      finishing = true
      listening = false
      deps.openMenu(
        { label, title: 'Recognizing…', rows: [['Deepgram · Nova-3', ''], ['Double tap to cancel', '']] },
        [['Cancel', cancelAndBack]],
        cancelAndBack
      )
      try {
        const transcript = await promise
        if (id === run) await onTranscript(transcript, () => id !== run)
      } catch (error) {
        if (id !== run) return
        const detail = error instanceof Error ? error.message : 'Voice recognition failed.'
        deps.openMenu(
          { label, title: 'Try again', rows: [[detail.slice(0, 44), '']] },
          [['Speak again', () => void listenWithMenu(label, promptRow, onTranscript)], ['Cancel', cancelAndBack]],
          cancelAndBack
        )
      }
    }

    try {
      const capture = await startVoiceCapture({
        bridge,
        source: bridge ? 'glasses' : 'phone',
        onAutoFinish: promise => void handleResult(promise)
      })
      if (id !== run) return capture.cancel()
      deps.openMenu(
        { label, title: 'Listening…', rows: [[promptRow, ''], ['Tap Done when finished', '']] },
        [
          ['Done speaking', () => void handleResult(capture.finish())],
          ['Cancel', cancelAndBack]
        ],
        cancelAndBack
      )
    } catch (error) {
      if (id !== run) return
      listening = false
      const detail = error instanceof Error ? error.message : 'Check microphone access.'
      deps.openMenu(
        { label, title: 'Mic unavailable', rows: [[detail.slice(0, 44), '']] },
        [['Cancel', cancelAndBack]],
        cancelAndBack
      )
    }
  }

  function startVoiceSearch() {
    void listenWithMenu('Voice search', 'Say a US stock or ETF', async (transcript, cancelled) => {
      const { symbol } = await resolveSpokenSymbol(transcript)
      if (!cancelled()) deps.onSelectSymbol(symbol)
    })
  }

  function startVoiceFavorite() {
    void listenWithMenu('Add favorite', 'Say a US stock or ETF', async (transcript, cancelled) => {
      const { symbol } = await resolveSpokenSymbol(transcript)
      if (!cancelled()) deps.onAddFavorite(symbol)
    })
  }

  function startVoiceHolding(seed: Partial<VoiceHoldingDraft> = {}) {
    const promptRow = !seed.symbol
      ? 'Say stock, shares & price'
      : seed.quantity === undefined && seed.price === undefined
        ? `${seed.symbol} · Say shares & price`
        : seed.quantity === undefined
          ? `${seed.symbol} · Say share count`
          : `${seed.symbol} · Say share price`

    void listenWithMenu('Add holding', promptRow, async (transcript, cancelled) => {
      const parsed = parseVoiceHolding(transcript)
      let symbol = parsed.symbol ?? (hasUnknownWords(transcript) ? undefined : seed.symbol)
      if (!symbol && parsed.quantity === undefined && parsed.price === undefined) {
        throw Error('No stock, shares or price heard.')
      }
      let name: string | undefined
      if (symbol) {
        const known = lookupStockEntry(symbol)
        if (known) name = known.name
        else {
          const verified = await fetchStockQuote(symbol)
          symbol = verified.symbol
        }
      }
      if (cancelled()) return
      // With only the price missing, a bare number is the price. Otherwise the latest words win.
      const barePrice = seed.quantity !== undefined && seed.price === undefined &&
        parsed.price === undefined && !mentionsQuantity(transcript)
      const quantity = barePrice ? seed.quantity : parsed.quantity ?? seed.quantity
      const price = barePrice ? parsed.quantity : parsed.price ?? seed.price

      if (!symbol || quantity === undefined || price === undefined) {
        startVoiceHolding({ symbol, quantity, price })
        return
      }

      const total = (quantity * price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      deps.openMenu(
        {
          label: 'Confirm holding',
          title: symbol,
          rows: [
            ['Quantity', String(quantity)],
            ['Price', '$' + price.toFixed(2)],
            ['Total', '$' + total]
          ]
        },
        [
          ['Confirm add', () => deps.onAddHolding({ symbol: symbol!, name, quantity, price })],
          ['Speak again', () => startVoiceHolding()],
          ['Cancel', cancelAndBack]
        ],
        cancelAndBack
      )
    })
  }

  return { startVoiceSearch, startVoiceFavorite, startVoiceHolding, stop, interrupt }
}
