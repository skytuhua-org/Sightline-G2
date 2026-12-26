import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  findJavaScriptAssetReferences,
  findPackedTextSecrets,
  verifyEhpk,
  verifySha256Sidecar
} from '../scripts/ehpk-verify.mjs'

const xorKey = 'EVEN REALITIES'
const encoder = new TextEncoder()

function bytes(value) {
  return typeof value === 'string' ? encoder.encode(value) : value
}

function concat(parts) {
  const total = parts.reduce((length, part) => length + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function xorField(value) {
  const input = bytes(value)
  const out = new Uint8Array(input.length)
  for (let index = 0; index < input.length; index++) {
    out[index] = input[index] ^ xorKey.charCodeAt(index % xorKey.length)
  }
  return out
}

function zstdStore(value) {
  const input = bytes(value)
  const chunks = []
  for (let position = 0; position < input.length; position += 131072) {
    chunks.push(input.subarray(position, Math.min(position + 131072, input.length)))
  }
  if (!chunks.length) chunks.push(new Uint8Array(0))
  const out = new Uint8Array(6 + chunks.reduce((length, chunk) => length + 3 + chunk.length, 0))
  out.set([0x28, 0xb5, 0x2f, 0xfd, 0, 7 << 3])
  let offset = 6
  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index]
    const header = (index === chunks.length - 1 ? 1 : 0) | (chunk.length << 3)
    out[offset++] = header & 255
    out[offset++] = (header >> 8) & 255
    out[offset++] = (header >> 16) & 255
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out.subarray(0, offset)
}

function fileRecord(name, value) {
  const plain = bytes(value && typeof value === 'object' && 'data' in value ? value.data : value)
  const compressed = value && typeof value === 'object' && 'compressed' in value ? value.compressed : zstdStore(plain)
  const nameBytes = encoder.encode(name)
  const header = new Uint8Array(16)
  header.set([0xe4, 0xba, 0xa9, 0xba])
  const view = new DataView(header.buffer)
  view.setUint32(4, compressed.length, true)
  view.setUint32(8, plain.length, true)
  view.setUint16(12, 0xb701, true)
  view.setUint16(14, nameBytes.length, true)
  return concat([header, xorField(nameBytes), xorField(compressed)])
}

function directoryRecord(name) {
  const nameBytes = encoder.encode(name)
  const header = new Uint8Array(8)
  header.set([0xe5, 0xba, 0xa9, 0xba, 0xbd, 0xaa])
  new DataView(header.buffer).setUint16(6, nameBytes.length, true)
  return concat([header, xorField(nameBytes)])
}

function directoriesFor(files) {
  const directories = new Set()
  for (const name of Object.keys(files)) {
    const parts = name.split('/')
    for (let length = 1; length < parts.length; length++) {
      directories.add(parts.slice(0, length).join('/'))
    }
  }
  return [...directories].sort()
}

function makeEhpk(files, { extraDirectories = [], extraFiles = [] } = {}) {
  const header = new Uint8Array(20)
  header.set([0x45, 0x48, 0x50, 0x4b, 1, 0, 1, 0])
  const headerView = new DataView(header.buffer)
  headerView.setUint32(8, 20, true)
  headerView.setUint32(12, 9, true)
  const records = []
  for (const directory of [...new Set([...directoriesFor(files), ...extraDirectories])].sort()) {
    records.push(directoryRecord(directory))
  }
  for (const [name, value] of Object.entries(files)) records.push(fileRecord(name, value))
  for (const [name, value] of extraFiles) records.push(fileRecord(name, value))
  const body = concat([header, ...records])
  const footer = concat([
    new Uint8Array([0xe3, 0xba, 0xa9, 0xba]),
    createHash('sha512').update(body).digest()
  ])
  return concat([body, footer])
}

const manifest = {
  package_id: 'com.example.fixture',
  edition: '202601',
  name: 'Fixture',
  version: '1.0.0',
  min_app_version: '1.0.0',
  min_sdk_version: '0.0.1',
  entrypoint: 'index.html',
  permissions: [],
  supported_languages: ['en']
}

function baseFiles(overrides = {}) {
  return {
    'app.json': JSON.stringify(manifest, null, 2),
    'dist/index.html': '<script src="./assets/index.js"></script><link href="./assets/index.css">',
    'dist/assets/index.js': 'console.log("fixture")\n',
    'dist/assets/index.css': '',
    'dist/THIRD-PARTY.txt': '',
    'dist/LICENSE': '',
    ...overrides
  }
}

function verify(files, options) {
  return verifyEhpk(makeEhpk(files, options), manifest, 'fixture.ehpk')
}

function assertVerifyThrows(files, pattern, options) {
  assert.throws(() => verify(files, options), pattern)
}

test('accepts a well-formed fixture package', () => {
  const result = verify(baseFiles())
  assert.equal(result.records.size, 6)
  assert.deepEqual([...result.records.keys()].sort(), [
    'app.json',
    'dist/LICENSE',
    'dist/THIRD-PARTY.txt',
    'dist/assets/index.css',
    'dist/assets/index.js',
    'dist/index.html'
  ])
})

test('rejects file and directory records outside app.json or dist', () => {
  assertVerifyThrows(baseFiles({ 'index.html': '<html></html>' }), /outside app\.json or dist\//)
  assertVerifyThrows(baseFiles(), /outside app\.json or dist\//, { extraDirectories: ['etc'] })
})

test('rejects duplicate archive paths', () => {
  assertVerifyThrows(baseFiles(), /duplicate path/, {
    extraFiles: [['dist/LICENSE', 'duplicate']]
  })
})

test('accepts digits including zero in otherwise safe archive paths', () => {
  const files = baseFiles()
  delete files['dist/assets/index.js']
  files['dist/assets/index-t0ZT88eV.js'] = 'console.log(0)\n'
  files['dist/index.html'] = '<script src="./assets/index-t0ZT88eV.js"></script><link href="./assets/index.css">'
  const result = verify(files)
  assert.equal(result.records.has('dist/assets/index-t0ZT88eV.js'), true)
})

test('rejects footer truncation and checksum tampering', () => {
  const artifact = makeEhpk(baseFiles())
  assert.throws(
    () => verifyEhpk(artifact.slice(0, -1), manifest, 'fixture.ehpk'),
    /footer length is invalid/
  )
  const tampered = new Uint8Array(artifact)
  tampered[tampered.length - 1] ^= 1
  assert.throws(
    () => verifyEhpk(tampered, manifest, 'fixture.ehpk'),
    /footer checksum mismatch/
  )
})

test('preserves path traversal, hidden-file, and source-map rejection', () => {
  assertVerifyThrows(baseFiles({ 'dist/../evil.js': 'x' }), /unsafe path/)
  assertVerifyThrows(baseFiles({ 'dist\\evil.js': 'x' }), /unsafe path/)
  assertVerifyThrows(baseFiles({ 'dist/evil\0.js': 'x' }), /unsafe path/)
  assertVerifyThrows(baseFiles({ 'dist/.secret.js': 'x' }), /hidden file/)
  assertVerifyThrows(baseFiles({ 'dist/assets/index.js.map': 'x' }), /source map/)
  assertVerifyThrows(baseFiles({ 'dist/assets/index.MAP': 'x' }), /source map/)
})

test('rejects records beyond the decompression safety limit even when the declared size matches', () => {
  const huge = new Uint8Array(16 * 1024 * 1024 + 1)
  assertVerifyThrows(
    baseFiles({ 'dist/blob.bin': { data: huge, compressed: zstdStore(huge) } }),
    /decompression safety limit/
  )
})

test('preserves manifest and license-notice requirements', () => {
  const mismatched = JSON.stringify({ ...manifest, version: '9.9.9' }, null, 2)
  assertVerifyThrows(baseFiles({ 'app.json': mismatched }), /manifest mismatch for version/)
  const withoutLicense = baseFiles()
  delete withoutLicense['dist/LICENSE']
  assertVerifyThrows(withoutLicense, /missing dist\/LICENSE/)
})

test('preserves CSS url asset validation', () => {
  assertVerifyThrows(
    baseFiles({ 'dist/assets/index.css': '@font-face{src:url(./missing.woff2)}' }),
    /missing CSS asset dist\/assets\/missing\.woff2/
  )
})

test('rejects missing literal JavaScript asset references', () => {
  const viteStyle = 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/missing.png"])))=>i.map(i=>d[i]);\n'
  assertVerifyThrows(
    baseFiles({ 'dist/assets/index.js': viteStyle }),
    /missing JavaScript asset dist\/assets\/missing\.png/
  )
})

test('accepts present literal JavaScript asset references', () => {
  const result = verify(baseFiles({
    'dist/assets/index.js': 'export const icon="assets/missing.png"\n',
    'dist/assets/missing.png': 'png bytes'
  }))
  assert.equal(result.records.has('dist/assets/missing.png'), true)
})

test('JavaScript asset scanning ignores comments, regexes, URLs, prose, and prefixes', () => {
  const source = [
    'const note="see assets/missing.png"',
    'const label="API token"',
    'const prefix="assets/"',
    'const dynamicPrefix="assets/icon-"',
    'const directoryLikePrefix="assets/icons"',
    'const url="https://example.com/assets/missing.png"',
    'const re=/' + 'assets\\/' + 'missing.png/',
    '// assets/missing.png'
  ].join('\n')
  assert.deepEqual(findJavaScriptAssetReferences(source, 'fixture.js'), [])
  const result = verify(baseFiles({ 'dist/assets/index.js': source }))
  assert.equal(result.records.has('dist/assets/index.js'), true)
})

test('JavaScript asset scanning decodes string literals without executing them', () => {
  assert.deepEqual(
    findJavaScriptAssetReferences('const icon="\\u0061ssets/missing.png"', 'fixture.js'),
    ['assets/missing.png']
  )
})

test('rejects invalid zstd payloads even in records not otherwise scanned as text', () => {
  assertVerifyThrows(
    baseFiles({
      'dist/blob.bin': { data: '12345', compressed: new Uint8Array([1, 2, 3]) }
    }),
    /zstd content is invalid/
  )
  assertVerifyThrows(
    baseFiles({
      'dist/blob.bin': { data: '12345', compressed: zstdStore('123') }
    }),
    /decompressed to the wrong size/
  )
  assertVerifyThrows(
    baseFiles({
      'dist/blob.bin': { data: '', compressed: new Uint8Array(0) }
    }),
    /empty zstd frame/
  )
})

test('rejects high-confidence packed secret material without printing the secret', () => {
  let error
  try {
    verify(baseFiles({
      'dist/assets/index.js': 'const key="sk-proj-AbCdEfGhIjKlMnOpQrStUvWx"\n'
    }))
  } catch (caught) {
    error = caught
  }
  assert.equal(Boolean(error), true)
  assert.match(error.message, /OpenAI or Anthropic API key/)
  assert.equal(error.message.includes('AbCdEfGhIjKlMnOpQrStUvWx'), false)
})

test('secret scan ignores UI words and obvious synthetic examples', () => {
  const text = [
    'Enter your API token. Token and API key are labels, not secrets.',
    'sk_test_' + '012345678901234567890123',
    'AKIAIOSFODNN7EXAMPLE',
    'ghp_' + 'x'.repeat(36)
  ].join('\n')
  assert.deepEqual(findPackedTextSecrets(text), [])
  const result = verify(baseFiles({ 'dist/assets/index.js': `const text=${JSON.stringify(text)}\n` }))
  assert.equal(result.records.has('dist/assets/index.js'), true)
})

test('verifies sidecar format and digest against a fresh artifact hash', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ehpk-sidecar-'))
  try {
    const artifact = join(directory, 'artifact.ehpk')
    writeFileSync(artifact, 'artifact bytes')
    const digest = createHash('sha256').update('artifact bytes').digest('hex')
    writeFileSync(`${artifact}.sha256`, `${digest}  ${artifact}\n`)
    assert.equal(verifySha256Sidecar(artifact).digest, digest)

    writeFileSync(`${artifact}.sha256`, `${digest}  ${artifact}\r\n`)
    assert.throws(() => verifySha256Sidecar(artifact), /must exactly use/)

    writeFileSync(`${artifact}.sha256`, `${'0'.repeat(64)}  ${artifact}\n`)
    assert.throws(() => verifySha256Sidecar(artifact), /does not exactly match/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
