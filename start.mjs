import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { ibkrHistory, ibkrPortfolio, ibkrSymbols } from './ibkr.mjs'
import { transcribe } from './speech.mjs'

const port = Number(process.env.SIGHTLINE_PORT || 8787)
const loopback = '127.0.0.1:' + port
const addresses = Object.values(networkInterfaces()).flat()
  .filter(item => item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.'))
  .map(item => item.address + ':' + port)
const path = '/view/' + randomBytes(20).toString('hex') + '/'
const index = readFileSync(new URL('./dist/index.html', import.meta.url), 'utf8')
const types = { js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' }
let latest
let revision = 0
let sharePortfolio = false

async function publish(req) {
  const parts = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 800000) throw Error('Frame too large')
    parts.push(chunk)
  }
  const png = Buffer.concat(parts)
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47 ||
      png.readUInt32BE(16) !== 576 || png.readUInt32BE(20) !== 288) {
    throw Error('Invalid PNG dimensions')
  }
  latest = { png, time: Date.now(), revision: '"' + (++revision) + '"' }
}
setInterval(() => {
  if (latest && Date.now() - latest.time > 10000) latest = undefined
}, 1000).unref()

const server = createServer(async (req, res) => {
  function send(status, body, type = 'text/plain') {
    res.writeHead(status, {
      'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Cross-Origin-Resource-Policy': 'same-origin'
    })
    res.end(body)
  }

  const local = req.socket.remoteAddress === '127.0.0.1' && req.headers.host === loopback
  const receiver = addresses.includes(req.headers.host) && req.url.startsWith(path)
  if (!local && !receiver) return send(404)
  const page = req.url.slice(receiver ? path.length : 1)
  if (local && page === 'share-portfolio') {
    if (req.headers['x-sightline'] !== 'portfolio') return send(403)
    if (req.method !== 'GET') {
      if (req.headers.origin !== 'http://' + loopback) return send(403)
      if (req.method !== 'POST' && req.method !== 'DELETE') return send(405)
      sharePortfolio = req.method === 'POST'
    }
    return send(200, JSON.stringify(sharePortfolio), 'application/json')
  }
  if (page === 'speech') {
    if (req.method !== 'POST') return send(405)
    if (req.headers['x-sightline'] !== 'voice' || req.headers.origin !== 'http://' + req.headers.host) {
      return send(403)
    }
    return transcribe(req, send)
  }
  if (local && page === 'frame') {
    if (req.headers.origin !== 'http://' + loopback) return send(403)
    if (req.method === 'DELETE') {
      latest = undefined
      return send(204)
    }
    if (req.method !== 'POST' || req.headers['content-type'] !== 'image/png') return send(400)
    try {
      await publish(req)
      return send(204)
    } catch {
      return send(400)
    }
  }
  if (req.method !== 'GET') return send(405)
  const account = /^portfolio(?:\/([a-f0-9-]{36})(?:\/(\d+)\/(1|5|15|60|240|1440))?)?$/.exec(page)
  if (account) {
    const denied = () => send(403, JSON.stringify({ error: 'Enable Share portfolio on your desktop.' }), 'application/json')
    if (req.headers['x-sightline'] !== 'portfolio' || (receiver && !sharePortfolio)) return denied()
    try {
      const snapshot = await ibkrPortfolio(account[1])
      if (receiver && !sharePortfolio) return denied()
      if (!account[2]) return send(200, JSON.stringify(snapshot), 'application/json')
      const holding = snapshot.holdings.find(row => row.contractId === Number(account[2]))
      if (!holding) throw Error('Position unavailable. Refresh your portfolio.')
      const history = await ibkrHistory(holding.symbol, Number(account[3]), holding.contractId)
      if (receiver && !sharePortfolio) return denied()
      const { contractId, currency, average, quantity } = holding
      return send(200, JSON.stringify({ ...history, position: { contractId, currency, average, quantity } }), 'application/json')
    } catch (error) {
      return send(503, JSON.stringify({ error: error.message }), 'application/json')
    }
  }
  if (page.startsWith('ibkr/')) {
    // Only the local app or a paired receiver can request a supported chart.
    if (req.headers['x-sightline'] !== 'chart') return send(403)
    const chart = /^ibkr\/([A-Z]+)\/(1|5|15|60|240|1440)$/.exec(page)
    if (!chart || !ibkrSymbols.includes(chart[1])) return send(400)
    try {
      const history = await ibkrHistory(chart[1], Number(chart[2]))
      return send(200, JSON.stringify(history), 'application/json')
    } catch (error) {
      return send(503, JSON.stringify({ error: error.message }), 'application/json')
    }
  }
  if (local && page === 'pair') {
    return send(200, JSON.stringify(addresses.map(host => 'http://' + host + path)), 'application/json')
  }
  if (receiver && page === 'frame') {
    if (!latest || Date.now() - latest.time > 10000) return send(204)
    if (latest.revision === req.headers['if-none-match']) return send(304)
    res.setHeader('ETag', latest.revision)
    return send(200, latest.png, 'image/png')
  }
  if (page === '' || page === 'index.html') {
    const role = local ? 'sender' : 'receiver'
    const attributes = 'data-role="' + role + '" data-voice="' + Boolean(process.env.DEEPGRAM_API_KEY) + '"'
    return send(200, index.replace('data-role="standalone"', attributes), 'text/html; charset=utf-8')
  }
  const match = /^assets\/[\w.-]+\.(css|js|woff2)$/.exec(page)
  if (match) {
    try {
      return send(200, readFileSync(new URL('./dist/' + page, import.meta.url)), types[match[1]])
    } catch { /* stale asset */ }
  }
  send(404)
})

server.listen(port, '0.0.0.0', () => {
  const url = 'http://' + loopback
  console.log('Open Sightline in Chrome or Edge at ' + url + '  (Ctrl+C to stop)')
  if (process.argv.includes('--open')) {
    const [command, ...args] = process.platform === 'win32' ? ['cmd', '/c', 'start', '', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url]
    spawn(command, args, { stdio: 'ignore' }).on('error', () => console.log('Open the address above.'))
  }
})
