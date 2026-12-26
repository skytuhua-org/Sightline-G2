const snapshotMime = /^image\/(png|jpeg|webp)$/
const base64Body = /^[A-Za-z0-9+/]+={0,2}$/
// The output is only 576×288. Eight MiB is already generous for a compressed
// phone screenshot while keeping bridge payloads bounded on memory-constrained devices.
const maximumSnapshotBytes = 8 * 1024 * 1024
const maximumSnapshotBase64Length = Math.ceil(maximumSnapshotBytes / 3) * 4

// The album bridge is outside the page's trust boundary. Build a data URL only
// from a strictly allowlisted image type and canonical base64 payload.
export function albumSnapshotDataUrl(asset: { mimeType?: unknown, base64?: unknown } | null | undefined) {
  if (!asset || typeof asset.mimeType !== 'string' || typeof asset.base64 !== 'string') {
    throw Error('Invalid snapshot data from the photo library.')
  }
  const mimeType = asset.mimeType.trim().toLowerCase()
  if (!snapshotMime.test(mimeType)) throw Error('Choose a PNG, JPEG, or WebP image.')
  const raw = asset.base64
  if (raw.length > maximumSnapshotBase64Length) throw Error('Snapshot image is too large.')
  if (!raw || !base64Body.test(raw) || raw.length % 4 === 1) throw Error('Invalid snapshot data from the photo library.')
  const body = raw.replace(/=+$/, '')
  const padding = (4 - body.length % 4) % 4
  const decodedBytes = (body.length + padding) * 3 / 4 - padding
  if (decodedBytes > maximumSnapshotBytes) throw Error('Snapshot image is too large.')
  return `data:${mimeType};base64,${body}${'='.repeat(padding)}`
}
