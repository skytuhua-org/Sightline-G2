import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'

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
    return send(200, index.replace('data-role="standalone"', local ? 'data-role="sender"' : 'data-role="receiver"'), 'text/html; charset=utf-8')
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
