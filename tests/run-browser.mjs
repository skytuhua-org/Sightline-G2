import { spawn, spawnSync } from 'node:child_process'
import net from 'node:net'
import { existsSync } from 'node:fs'

if (!existsSync('dist/index.html')) {
  console.error('dist/index.html is missing. Run npm run build first.')
  process.exit(1)
}

function openPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

const port = await openPort()
const origin = `http://127.0.0.1:${port}`
const server = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'
], { stdio: ['ignore', 'pipe', 'pipe'] })

let serverOutput = ''
server.stdout.on('data', data => { serverOutput += data })
server.stderr.on('data', data => { serverOutput += data })

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw Error('vite preview exited: ' + serverOutput)
    try {
      const response = await fetch(origin)
      if (response.ok) return
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw Error('vite preview did not start: ' + serverOutput)
}

const files = [
  'tests/phone.browser.cjs',
  'tests/accessibility.browser.cjs',
  'tests/navigation.browser.cjs',
  'tests/flex.browser.cjs',
  'tests/brokers.browser.cjs',
  'tests/persistence.browser.cjs',
  'tests/glasses-flow.browser.cjs',
  'tests/snapshot.browser.cjs',
  'tests/visibility.browser.cjs',
  'tests/live.browser.cjs',
  'tests/voice-and-zoom.browser.cjs'
]

try {
  await waitForServer()
  const failures = []
  for (const file of files) {
    console.log('\n[browser] ' + file)
    const result = spawnSync(process.execPath, [file], {
      stdio: 'inherit',
      env: { ...process.env, SIGHTLINE_TEST_URL: origin }
    })
    if (result.status !== 0) failures.push(file)
  }
  if (failures.length) throw Error('Browser checks failed: ' + failures.join(', '))
  console.log('\nAll browser integration checks passed at ' + origin)
} finally {
  server.kill()
}
