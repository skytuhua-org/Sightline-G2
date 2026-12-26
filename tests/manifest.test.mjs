import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync('app.json', 'utf8'))
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const html = readFileSync('index.html', 'utf8')

test('public app manifest and network whitelist match the actual external surface', () => {
  assert.match(manifest.package_id, /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/)
  assert.equal(manifest.edition, '202601')
  assert.ok(manifest.name.length <= 20)
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.equal(manifest.version, pkg.version)
  assert.match(manifest.min_sdk_version, /^\d+\.\d+\.\d+$/)
  assert.equal(manifest.min_sdk_version, pkg.dependencies['@evenrealities/even_hub_sdk'])
  assert.equal(manifest.entrypoint, 'index.html')
  assert.deepEqual(manifest.supported_languages, ['en'])

  const network = manifest.permissions.find(permission => permission.name === 'network')
  assert.ok(network)
  assert.ok(network.desc.length <= 300)
  assert.deepEqual(network.whitelist, [
    'https://fintable.io',
    'https://finnhub.io',
    'wss://ws.finnhub.io',
    'https://ndcdyn.interactivebrokers.com',
    'wss://api.deepgram.com',
    'https://www.tradingview.com',
    'https://github.com'
  ])
  assert.ok(network.whitelist.every(origin => /^wss:\/\/|^https:\/\//.test(origin) && !origin.endsWith('/')))

  const csp = /Content-Security-Policy" content="([^"]+)/.exec(html)?.[1]
  const connect = /connect-src ([^;]+)/.exec(csp)?.[1].split(/\s+/) ?? []
  for (const origin of connect) assert.ok(network.whitelist.includes(origin), origin + ' missing from whitelist')

  const externalOrigins = [...html.matchAll(/href="(https:\/\/[^"]+)/g)]
    .map(match => new URL(match[1]).origin)
  for (const origin of externalOrigins) assert.ok(network.whitelist.includes(origin), origin + ' missing from whitelist')

  const names = manifest.permissions.map(permission => permission.name)
  assert.deepEqual(names, ['g2-microphone', 'phone-microphone', 'album', 'network'])
})
