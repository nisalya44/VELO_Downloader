import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  normalizeInterruptedDownloads,
  toDownloadItemView,
  type DownloadRecord
} from '../src/main/downloads/DownloadTypes.ts'

function makeRecord(overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  return {
    id: 'download-1',
    sourceUrl: 'https://media.example.test/video.mp4?token=private',
    fileName: 'video.mp4',
    filePath: null,
    partialPath: 'video.mp4.part',
    thumbnailUrl: null,
    resolution: '1080p',
    container: 'mp4',
    totalBytes: 1000,
    receivedBytes: 400,
    etag: '"version-1"',
    lastModified: null,
    acceptRanges: true,
    status: 'downloading',
    errorMessage: null,
    createdAt: 1000,
    updatedAt: 1500,
    completedAt: null,
    ...overrides
  }
}

test('normalizes interrupted downloads without changing the input', () => {
  const records = [
    makeRecord({ id: 'downloading', status: 'downloading' }),
    makeRecord({ id: 'merging', status: 'merging' }),
    makeRecord({ id: 'paused', status: 'paused' }),
    makeRecord({ id: 'completed', status: 'completed' }),
    makeRecord({ id: 'failed', status: 'failed' })
  ]

  const recovered = normalizeInterruptedDownloads(records, 2000)

  assert.deepEqual(
    recovered.map((record) => record.status),
    ['queued', 'queued', 'paused', 'completed', 'failed']
  )

  assert.equal(recovered[0].receivedBytes, 400)
  assert.equal(recovered[0].partialPath, 'video.mp4.part')
  assert.equal(recovered[0].updatedAt, 2000)
  assert.equal(recovered[0].errorMessage, null)

  assert.equal(records[0].status, 'downloading')
  assert.equal(records[1].status, 'merging')
})

test('normalization returns independent record objects', () => {
  const original = makeRecord()
  const recovered = normalizeInterruptedDownloads([original], 3000)

  assert.notEqual(recovered[0], original)
  assert.equal(recovered[0].status, 'queued')
  assert.equal(original.status, 'downloading')
})

test('renderer view excludes private source and resume metadata', () => {
  const record = makeRecord()
  const view = toDownloadItemView(record)

  assert.equal(view.id, record.id)
  assert.equal(view.fileName, record.fileName)
  assert.equal(view.status, record.status)
  assert.equal(view.receivedBytes, 400)
  assert.equal(view.speedBytesPerSec, null)
  assert.equal(view.etaSeconds, null)

  assert.equal('sourceUrl' in view, false)
  assert.equal('etag' in view, false)
  assert.equal('lastModified' in view, false)
  assert.equal('partialPath' in view, false)
  assert.equal('acceptRanges' in view, false)
})

test('renderer capabilities reflect download status', () => {
  const downloading = toDownloadItemView(makeRecord({ status: 'downloading' }))
  const paused = toDownloadItemView(makeRecord({ status: 'paused' }))
  const completed = toDownloadItemView(makeRecord({ status: 'completed' }))
  const failed = toDownloadItemView(makeRecord({ status: 'failed' }))

  assert.equal(downloading.canPause, true)
  assert.equal(downloading.canResume, false)

  assert.equal(paused.canPause, false)
  assert.equal(paused.canResume, true)

  assert.equal(completed.canPause, false)
  assert.equal(completed.canResume, false)

  assert.equal(failed.canPause, false)
  assert.equal(failed.canResume, true)
})
