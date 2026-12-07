import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MediaDetectionCoordinator } from '../src/main/media/MediaDetectionCoordinator.ts'
import { createMediaDownloadRecord } from '../src/main/downloads/createMediaDownloadRecord.ts'
import { toDownloadItemView } from '../src/main/downloads/DownloadTypes.ts'

function makeCoordinator(
  url: string,
  overrides: Partial<Parameters<MediaDetectionCoordinator['addCandidate']>[2]> = {}
): MediaDetectionCoordinator {
  const coordinator = new MediaDetectionCoordinator({
    createId: () => 'candidate-1',
    now: () => 1234
  })
  coordinator.registerTab('tab-1')
  coordinator.addCandidate('tab-1', 0, {
    url,
    kind: 'video',
    source: 'network',
    title: 'Example video',
    container: 'mp4',
    height: 1080,
    sizeBytes: 4096,
    protection: 'unknown',
    ...overrides
  })
  return coordinator
}

test('creates a queued record from a current direct HTTP media candidate without exposing its URL in the view', () => {
  const sourceUrl = 'https://cdn.example.test/files/movie.mp4?signature=secret'
  const coordinator = makeCoordinator(sourceUrl)
  const record = createMediaDownloadRecord(coordinator, 'tab-1', 'candidate-1', {
    now: () => 5000,
    createId: () => 'download-1'
  })

  assert.equal(record.id, 'download-1')
  assert.equal(record.sourceUrl, sourceUrl)
  assert.equal(record.fileName, 'movie.mp4')
  assert.equal(record.status, 'queued')
  assert.equal(record.totalBytes, 4096)
  assert.equal(record.resolution, '1080p')
  assert.equal(record.createdAt, 5000)

  const view = toDownloadItemView(record)
  assert.equal('sourceUrl' in view, false)
})

test('refuses candidates explicitly marked DRM-protected', () => {
  const coordinator = makeCoordinator('https://cdn.example.test/movie.mp4', {
    protection: 'drm-protected'
  })
  assert.throws(
    () => createMediaDownloadRecord(coordinator, 'tab-1', 'candidate-1'),
    /Protected media cannot be downloaded/
  )
})

test('refuses HLS, DASH, HTML5 and unknown media candidates', () => {
  const manifest = makeCoordinator('https://cdn.example.test/master.m3u8', {
    source: 'hls',
    kind: 'unknown',
    container: 'm3u8'
  })
  assert.throws(
    () => createMediaDownloadRecord(manifest, 'tab-1', 'candidate-1'),
    /Only directly detected HTTP\(S\) media files/
  )

  const html5 = makeCoordinator('https://cdn.example.test/movie.mp4', {
    source: 'html5'
  })
  assert.throws(
    () => createMediaDownloadRecord(html5, 'tab-1', 'candidate-1'),
    /Only directly detected HTTP\(S\) media files/
  )
})

test('rejects a candidate after its document navigates', () => {
  const coordinator = makeCoordinator('https://cdn.example.test/movie.mp4')
  coordinator.beginDocumentNavigation('tab-1')
  assert.throws(
    () => createMediaDownloadRecord(coordinator, 'tab-1', 'candidate-1'),
    /candidate is no longer available/
  )
})

test('sanitizes reserved Windows filenames while retaining the media extension', () => {
  const coordinator = makeCoordinator('https://cdn.example.test/CON.mp4')
  const record = createMediaDownloadRecord(coordinator, 'tab-1', 'candidate-1')
  assert.equal(record.fileName, '_CON.mp4')
})
