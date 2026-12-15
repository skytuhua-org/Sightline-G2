import test from 'node:test'
import assert from 'node:assert/strict'
import { albumSnapshotDataUrl } from '../src/snapshot.ts'

test('album snapshots allow only png jpeg and webp base64 data', () => {
  assert.equal(
    albumSnapshotDataUrl({ mimeType: 'image/png', base64: 'aGVsbG8' }),
    'data:image/png;base64,aGVsbG8='
  )
  assert.equal(
    albumSnapshotDataUrl({ mimeType: 'IMAGE/JPEG', base64: 'aGVsbG8=' }),
    'data:image/jpeg;base64,aGVsbG8='
  )
  assert.equal(
    albumSnapshotDataUrl({ mimeType: 'image/webp', base64: 'AA==' }),
    'data:image/webp;base64,AA=='
  )
})

test('album snapshots reject unsupported or malformed bridge payloads', () => {
  for (const asset of [
    { mimeType: 'image/svg+xml', base64: 'AA==' },
    { mimeType: 'image/png; charset=utf-8', base64: 'AA==' },
    { mimeType: 'text/html', base64: 'AA==' },
    { mimeType: 'image/png', base64: 'AA==\n' },
    { mimeType: 'image/png', base64: 'data:image/png;base64,AA==' },
    { mimeType: 'image/png', base64: 'not base64!' },
    { mimeType: 'image/png', base64: 'A' },
    { mimeType: 'image/png', base64: '' },
    { mimeType: '', base64: 'AA==' },
    { base64: 'AA==' },
    { mimeType: 'image/png' },
    null
  ]) {
    assert.throws(() => albumSnapshotDataUrl(asset), /PNG, JPEG, or WebP|Invalid snapshot data/)
  }
})

test('album snapshots enforce the 8 MiB static-snapshot byte budget before data URLs', () => {
  const maximumDecodedBytes = 8 * 1024 * 1024
  const overBudget = Buffer.alloc(maximumDecodedBytes + 1).toString('base64')
  assert.equal(overBudget.length, 11_184_812, 'padding must not hide one decoded byte over budget')
  assert.throws(
    () => albumSnapshotDataUrl({ mimeType: 'image/png', base64: overBudget }),
    /too large/i
  )

  const overEncodedBudget = 'A'.repeat(11_184_813)
  assert.throws(
    () => albumSnapshotDataUrl({ mimeType: 'image/png', base64: overEncodedBudget }),
    /too large/i
  )
})
