const formats = new Set(['audio/webm', 'audio/mp4', 'audio/pcm'])
const calls = []

export async function transcribe(req, send) {
  const key = process.env.DEEPGRAM_API_KEY
  if (!key) return send(503, 'Set DEEPGRAM_API_KEY on the desktop and restart Sightline.')
  const type = req.headers['content-type']?.split(';')[0]
  if (!formats.has(type)) return send(415, 'Unsupported microphone format.')
  const now = performance.now()
  while (calls[0] <= now - 60000) calls.shift()
  if (calls.length >= 12) return send(429, 'Too many voice searches. Try again in a minute.')
  calls.push(now)

  const pcm = type === 'audio/pcm'
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      size += chunk.length
      if (size > (pcm ? 192000 : 256000)) return send(413, 'Voice clip too long.')
      chunks.push(chunk)
    }
    if (!size || (pcm && size % 2)) return send(400, 'Try speaking again.')
    const url = new URL('https://api.deepgram.com/v1/listen?model=nova-3&language=en')
    if (pcm) {
      url.searchParams.set('encoding', 'linear16')
      url.searchParams.set('sample_rate', '16000')
      url.searchParams.set('channels', '1')
    }
    const response = await fetch(url, {
      method: 'POST', body: Buffer.concat(chunks), redirect: 'error',
      headers: { Authorization: 'Token ' + key, 'Content-Type': type },
      signal: AbortSignal.timeout(10000)
    })
    if (!response.ok) {
      return send(502, 'Deepgram rejected the clip. Check your API key and credit.')
    }
    const result = await response.json()
    const text = result.results?.channels?.[0]?.alternatives?.[0]?.transcript
    if (!text?.trim()) return send(422, 'No speech detected. Try again.')
    return send(200, text.trim())
  } catch {
    return send(502, 'Could not reach Deepgram. Check your desktop connection.')
  }
}
