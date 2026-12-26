import { Buffer } from 'node:buffer'
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import ts from 'typescript'
import { Decompress } from 'fzstd'

const xorKey = 'EVEN REALITIES'
const utf8Decoder = new TextDecoder()
const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true })
const maxDecompressedRecordBytes = 16 * 1024 * 1024

function unxor(data, start, length) {
  const out = new Uint8Array(length)
  for (let index = 0; index < length; index++) {
    out[index] = data[start + index] ^ xorKey.charCodeAt(index % xorKey.length)
  }
  return out
}

function utf8(bytes) {
  return utf8Decoder.decode(bytes)
}

function utf8Strict(bytes) {
  return strictUtf8Decoder.decode(bytes)
}

function semverCompare(left, right) {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return 0
}

function decompressZstd(data, expectedSize) {
  if (!data.length) throw Error('empty zstd frame')
  const chunks = []
  let total = 0
  let overflow
  let finished = false
  const decoder = new Decompress((chunk, final) => {
    total += chunk.length
    if (total > maxDecompressedRecordBytes) {
      overflow ||= `decompression safety limit of ${maxDecompressedRecordBytes} bytes exceeded`
    } else if (total > expectedSize) {
      overflow ||= 'decompressed content exceeds the declared record size'
    } else {
      chunks.push(chunk)
    }
    if (final) finished = true
  })
  decoder.push(data, true)
  if (overflow) throw Error(overflow)
  if (!finished) throw Error('incomplete zstd frame')
  if (chunks.length === 1) return chunks[0]
  const output = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return output
}

function hasUnsafePathCharacter(name) {
  for (const character of name) {
    const code = character.codePointAt(0)
    if (character === '\\' || character === ':' || code < 32 || code === 127) return true
  }
  return false
}

function validateArchivePath(name, artifactName) {
  if (!name || hasUnsafePathCharacter(name) || name.split('/').some(part => !part || part === '.' || part === '..')) {
    throw Error(`${artifactName} contains unsafe path ${JSON.stringify(name)}`)
  }
}

function addArchiveEntry(entries, seenPaths, kind, name, artifactName) {
  validateArchivePath(name, artifactName)
  if (seenPaths.has(name)) throw Error(`${artifactName} contains duplicate path ${JSON.stringify(name)}`)
  seenPaths.add(name)
  entries.push({ kind, name })
}

function footerDigest(data, end) {
  return createHash('sha512').update(data.subarray(0, end)).digest()
}

export function inspectEhpk(bytes, artifactName = 'EHPK') {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (data.length < 20 || data[0] !== 0x45 || data[1] !== 0x48 || data[2] !== 0x50 || data[3] !== 0x4b) {
    throw Error(`${artifactName} does not have an EHPK header`)
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const records = new Map()
  const entries = []
  const seenPaths = new Set()
  let position = view.getUint32(8, true)
  if (position < 20 || position >= data.length) throw Error(`${artifactName} first-record offset is invalid`)
  while (position < data.length) {
    if (position + 4 > data.length) throw Error(`${artifactName} record is truncated`)
    const type = data[position]
    if (data[position + 1] !== 0xba || data[position + 2] !== 0xa9 || data[position + 3] !== 0xba) {
      throw Error(`${artifactName} record at ${position} has bad magic`)
    }
    if (type === 0xe3) {
      // evenhub-cli 0.3.1 terminates the archive with record magic plus a
      // SHA-512 digest of every byte preceding that footer record.
      const footerLength = 4 + 64
      if (position + footerLength !== data.length) throw Error(`${artifactName} footer length is invalid`)
      const expected = footerDigest(data, position)
      const actual = Buffer.from(data.subarray(position + 4, position + footerLength))
      if (!timingSafeEqual(expected, actual)) throw Error(`${artifactName} footer checksum mismatch`)
      return { records, entries }
    }
    if (type === 0xe5) {
      if (position + 8 > data.length) throw Error(`${artifactName} directory record is truncated`)
      const length = view.getUint16(position + 6, true)
      if (position + 8 + length > data.length) throw Error(`${artifactName} directory name is truncated`)
      const name = utf8Strict(unxor(data, position + 8, length))
      addArchiveEntry(entries, seenPaths, 'directory', name, artifactName)
      position += 8 + length
      continue
    }
    if (type !== 0xe4) throw Error(`${artifactName} record at ${position} has unknown type 0x${type.toString(16)}`)
    if (position + 16 > data.length) throw Error(`${artifactName} file record is truncated`)
    const compressed = view.getUint32(position + 4, true)
    const size = view.getUint32(position + 8, true)
    const nameLength = view.getUint16(position + 14, true)
    if (position + 16 + nameLength + compressed > data.length) throw Error(`${artifactName} file content is truncated`)
    const name = utf8Strict(unxor(data, position + 16, nameLength))
    addArchiveEntry(entries, seenPaths, 'file', name, artifactName)
    const contentOffset = position + 16 + nameLength
    let content
    records.set(name, {
      size,
      bytes: () => {
        if (content) return content
        let decompressed
        try {
          decompressed = decompressZstd(unxor(data, contentOffset, compressed), size)
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          throw Error(`${artifactName} ${name} zstd content is invalid: ${detail}`)
        }
        if (decompressed.length !== size) throw Error(`${artifactName} ${name} decompressed to the wrong size`)
        content = decompressed
        return content
      }
    })
    position += 16 + nameLength + compressed
  }
  throw Error(`${artifactName} footer is missing`)
}

function verifyArchiveLayout(entries, artifactName) {
  for (const entry of entries) {
    const allowed = entry.kind === 'directory'
      ? entry.name === 'dist' || entry.name.startsWith('dist/')
      : entry.name === 'app.json' || entry.name.startsWith('dist/')
    if (!allowed) {
      throw Error(`${artifactName} record ${JSON.stringify(entry.name)} is outside app.json or dist/`)
    }
  }
}

function archiveReference(baseFile, reference) {
  const clean = reference.split(/[?#]/, 1)[0]
  if (!clean || /^(?:data|blob|https?):/i.test(clean)) return undefined
  let decoded
  try {
    decoded = decodeURIComponent(clean)
  } catch {
    throw Error(`EHPK has an invalid encoded asset reference ${reference}`)
  }
  const parts = decoded.startsWith('/') ? ['dist'] : baseFile.split('/').slice(0, -1)
  for (const part of decoded.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (parts.length <= 1) throw Error(`EHPK asset reference escapes the package: ${reference}`)
      parts.pop()
    } else parts.push(part)
  }
  return parts.join('/')
}

// Only a complete string literal naming a file with an extension is treated
// as an asset reference. This keeps prose, comments, regexes, URLs, and
// dynamic prefixes out of the scan.
const exactJavaScriptAssetLiteral = /^(?:\.\/|\/)?assets\/[^\s"'`<>\\]+$/

function isCompleteJavaScriptAssetLiteral(text) {
  if (!exactJavaScriptAssetLiteral.test(text)) return false
  const path = text.split(/[?#]/, 1)[0]
  const filename = path.split('/').pop()
  return /\.[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(filename)
}

function isJavaScriptRecord(name) {
  return /\.(?:[cm]?js)$/i.test(name)
}

export function findJavaScriptAssetReferences(sourceText, recordName = 'bundle.js') {
  const sourceFile = ts.createSourceFile(recordName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  if (sourceFile.parseDiagnostics.length) {
    const diagnostic = sourceFile.parseDiagnostics[0]
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')
    throw Error(`EHPK cannot parse JavaScript record ${recordName} for asset scanning: ${message}`)
  }
  const references = []
  function visit(node) {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && isCompleteJavaScriptAssetLiteral(node.text)) {
      references.push(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return references
}

// High-confidence token shapes only: words such as "token" or "API key" are
// legitimate UI text and are never findings by themselves.
const secretPatterns = [
  {
    kind: 'private key material',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g
  },
  {
    kind: 'GitHub token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59})\b/g
  },
  {
    kind: 'AWS access key ID',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g
  },
  {
    kind: 'Stripe live secret key',
    pattern: /\b[rs]k_live_[A-Za-z0-9]{16,}\b/g
  },
  {
    kind: 'Slack token',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g
  },
  {
    kind: 'OpenAI or Anthropic API key',
    pattern: /\bsk-(?:(?:proj|ant)-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{32,})\b/g
  },
  {
    kind: 'Google API key',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g
  }
]

const placeholderWord = /(?:example|sample|placeholder|dummy|fake|test|your|change[-_]?me|not[-_]?secret)/i
const tokenPrefix = /^(?:gh[pousr]_|github_pat_|sk-(?:proj|ant)-|sk-|[rs]k_live_|xox[baprs]-|AIza|AKIA|ASIA)/

function isObviousPlaceholder(candidate) {
  if (placeholderWord.test(candidate)) return true
  const body = candidate.replace(tokenPrefix, '')
  return new Set(body).size <= 2
}

export function findPackedTextSecrets(text) {
  const findings = []
  for (const { kind, pattern } of secretPatterns) {
    for (const match of text.matchAll(pattern)) {
      if (!isObviousPlaceholder(match[0])) findings.push({ kind, index: match.index })
    }
  }
  return findings
}

function decodePackedText(bytes) {
  if (!bytes.length) return ''
  let controls = 0
  for (const byte of bytes) {
    if (byte === 0) return undefined
    if ((byte < 32 && byte !== 9 && byte !== 10 && byte !== 13) || byte === 127) controls++
  }
  if (controls / bytes.length > 0.01) return undefined
  try {
    return utf8Strict(bytes)
  } catch {
    return undefined
  }
}

function scanPackedTextSecrets(records, artifactName) {
  for (const [name, record] of records) {
    const text = decodePackedText(record.bytes())
    if (text === undefined) continue
    const [finding] = findPackedTextSecrets(text)
    if (finding) {
      throw Error(`${artifactName} ${name} appears to contain ${finding.kind}; remove credential material before packaging`)
    }
  }
}

export function verifyEhpk(bytes, manifest, artifactName = 'EHPK') {
  const { records, entries } = inspectEhpk(bytes, artifactName)
  verifyArchiveLayout(entries, artifactName)
  for (const entry of entries) {
    if (entry.name.split('/').some(part => part.startsWith('.'))) throw Error(`${artifactName} contains hidden file ${entry.name}`)
    if (entry.kind === 'file' && entry.name.toLowerCase().endsWith('.map')) throw Error(`${artifactName} contains source map ${entry.name}`)
  }

  const manifestRecord = records.get('app.json')
  if (!manifestRecord) throw Error(`${artifactName} is missing app.json`)
  const packagedManifest = JSON.parse(utf8(manifestRecord.bytes()))
  for (const key of ['package_id', 'edition', 'name', 'version', 'min_sdk_version', 'entrypoint', 'permissions', 'supported_languages']) {
    if (JSON.stringify(packagedManifest[key]) !== JSON.stringify(manifest[key])) {
      throw Error(`${artifactName} manifest mismatch for ${key}`)
    }
  }
  if (!/^\d+\.\d+\.\d+$/.test(packagedManifest.min_app_version || '') ||
      semverCompare(packagedManifest.min_app_version, manifest.min_app_version) < 0) {
    throw Error(`${artifactName} min_app_version ${packagedManifest.min_app_version} is invalid or below ${manifest.min_app_version}`)
  }
  const entrypoint = `dist/${packagedManifest.entrypoint}`
  for (const required of [entrypoint, 'dist/THIRD-PARTY.txt', 'dist/LICENSE']) {
    if (!records.has(required)) throw Error(`${artifactName} is missing ${required}`)
  }

  for (const record of records.values()) record.bytes()

  const html = utf8(records.get(entrypoint).bytes())
  for (const match of html.matchAll(/(?:src|href)="\.\/(assets\/[^"?#]+)/g)) {
    if (!records.has(`dist/${match[1]}`)) throw Error(`${artifactName} is missing referenced asset ${match[1]}`)
  }
  for (const name of records.keys()) {
    if (!name.endsWith('.css')) continue
    const css = utf8(records.get(name).bytes())
    for (const match of css.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g)) {
      const asset = archiveReference(name, match[1])
      if (asset && !records.has(asset)) throw Error(`${artifactName} is missing CSS asset ${asset} referenced by ${name}`)
    }
  }
  for (const name of records.keys()) {
    if (!isJavaScriptRecord(name)) continue
    const source = utf8(records.get(name).bytes())
    for (const reference of findJavaScriptAssetReferences(source, name)) {
      const asset = archiveReference(entrypoint, reference)
      if (asset && !records.has(asset)) throw Error(`${artifactName} is missing JavaScript asset ${asset} referenced by ${name}`)
    }
  }
  scanPackedTextSecrets(records, artifactName)
  return { records, entries, packagedManifest, entrypoint }
}

export function verifySha256Sidecar(output) {
  const writtenBytes = readFileSync(output)
  const digest = createHash('sha256').update(writtenBytes).digest('hex')
  const sidecarPath = `${output}.sha256`
  const contents = readFileSync(sidecarPath, 'utf8')
  const expected = `${digest}  ${output}\n`
  if (!/^[0-9a-f]{64}  [^\r\n]+\n$/.test(contents)) {
    throw Error(`${sidecarPath} must exactly use '<64 lowercase hex chars>  <filename>\\n' format`)
  }
  if (contents !== expected) {
    throw Error(`${sidecarPath} does not exactly match the re-hashed ${output}`)
  }
  return { digest, size: writtenBytes.length, contents }
}

export function writeAndVerifySha256Sidecar(output, artifactBytes) {
  const digest = createHash('sha256').update(artifactBytes).digest('hex')
  writeFileSync(`${output}.sha256`, `${digest}  ${output}\n`)
  return verifySha256Sidecar(output)
}
