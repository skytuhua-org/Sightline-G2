import { readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import pkg from '../package.json' with { type: 'json' }
import { verifyEhpk, writeAndVerifySha256Sidecar } from './ehpk-verify.mjs'

if (readFileSync('LICENSE', 'utf8') !== readFileSync('public/LICENSE', 'utf8')) {
  throw Error('public/LICENSE is out of sync with LICENSE')
}
const manifest = JSON.parse(readFileSync('app.json', 'utf8'))
if (manifest.version !== pkg.version) {
  throw Error(`Version mismatch: package.json is ${pkg.version} but app.json is ${manifest.version}`)
}
const sdkVersion = pkg.dependencies?.['@evenrealities/even_hub_sdk']
if (!/^\d+\.\d+\.\d+$/.test(sdkVersion || '')) {
  throw Error('@evenrealities/even_hub_sdk must be pinned to an exact x.y.z version')
}
if (manifest.min_sdk_version !== sdkVersion) {
  throw Error(`SDK mismatch: app.json min_sdk_version is ${manifest.min_sdk_version} but @evenrealities/even_hub_sdk is ${sdkVersion}`)
}
const output = `Sightline-${pkg.version}.ehpk`
const result = spawnSync(process.execPath, [
  'node_modules/@evenrealities/evenhub-cli/main.js',
  'pack', 'app.json', 'dist', '--sdk-ver', sdkVersion, '-o', output
], { stdio: 'inherit' })

if (result.status !== 0) process.exit(result.status ?? 1)

rmSync(`${output}.sha256`, { force: true })
const bytes = readFileSync(output)
if (!bytes.length) throw Error(output + ' is empty')
try {
  const { records } = verifyEhpk(bytes, manifest, output)
  const verified = writeAndVerifySha256Sidecar(output, bytes)
  console.log(`${output} · ${verified.size} bytes · sha256 ${verified.digest}`)
  console.log(`Verified EHPK manifest, ${records.size} files, entrypoint, assets, license notices and packed-text secret scan.`)
} catch (error) {
  rmSync(`${output}.sha256`, { force: true })
  throw error
}
