import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { countDownloadsByFilter, filterDownloads } from '../src/shared/downloads.ts'

function item(id: string, fileName: string, status: string, createdAt: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    fileName,
    filePath: null,
    thumbnailUrl: null,
    resolution: null,
    container: null,
    totalBytes: null,
    receivedBytes: 0,
    speedBytesPerSec: null,
    etaSeconds: null,
    status,
    errorMessage: null,
    canPause: false,
    canResume: false,
    createdAt,
    ...extra
  }
}

const items = [
  item('a', 'Holiday Clip.mp4', 'downloading', 100, { resolution: '1080p', container: 'mp4' }),
  item('b', 'lecture.webm', 'completed', 300, { resolution: '720p', container: 'webm' }),
  item('c', 'broken.mkv', 'failed', 200, { container: 'mkv' }),
  item('d', 'later.mp4', 'queued', 400),
  item('e', 'stopped.mp4', 'cancelled', 50),
  item('f', 'resting.mp4', 'paused', 10),
  item('g', 'joining.mp4', 'merging', 20)
]

test('empty store gives empty results and zero counts', () => {
  assert.deepEqual(filterDownloads([], 'all', ''), [])
  assert.deepEqual(countDownloadsByFilter([]), { all: 0, active: 0, queued: 0, paused: 0, completed: 0, failed: 0 })
})

test('filters follow the shared status groups and sort newest first', () => {
  assert.deepEqual(filterDownloads(items as never, 'all', '').map((i) => i.id), ['d', 'b', 'c', 'a', 'e', 'g', 'f'])
  assert.deepEqual(filterDownloads(items as never, 'active', '').map((i) => i.id), ['a', 'g'])
  assert.deepEqual(filterDownloads(items as never, 'failed', '').map((i) => i.id), ['c', 'e'])
  assert.deepEqual(filterDownloads(items as never, 'completed', '').map((i) => i.id), ['b'])
})

test('search is case-insensitive over name, resolution and container', () => {
  assert.deepEqual(filterDownloads(items as never, 'all', 'HOLIDAY').map((i) => i.id), ['a'])
  assert.deepEqual(filterDownloads(items as never, 'all', '720').map((i) => i.id), ['b'])
  assert.deepEqual(filterDownloads(items as never, 'all', ' webm ').map((i) => i.id), ['b'])
  assert.deepEqual(filterDownloads(items as never, 'completed', 'holiday'), [])
  assert.deepEqual(filterDownloads(items as never, 'all', 'nothing-matches'), [])
})

test('filtering never mutates the input array', () => {
  const copy = [...items]
  filterDownloads(items as never, 'all', '')
  assert.deepEqual(items, copy)
})

test('counts match each chip', () => {
  assert.deepEqual(countDownloadsByFilter(items as never), {
    all: 7,
    active: 2,
    queued: 1,
    paused: 1,
    completed: 1,
    failed: 2
  })
})
test('search counts ignore capitalisation and narrow every filter count', async () => {
  // @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
  const { countDownloadsByFilter, filterDownloads } = await import('../src/shared/downloads.ts')
  const make = (id: string, fileName: string, status: string) =>
    ({ id, fileName, status, resolution: null, container: 'mp4', createdAt: 1 }) as never
  const items = [
    make('1', 'Kalyani (Official).mp4', 'completed'),
    make('2', 'other song.mp4', 'completed'),
    make('3', 'KALYANI live.mp4', 'failed')
  ]

  assert.equal(filterDownloads(items, 'all', 'kalyani').length, 2)
  const counts = countDownloadsByFilter(items, 'KaLyAnI')
  assert.equal(counts.all, 2)
  assert.equal(counts.completed, 1)
  assert.equal(counts.failed, 1)
  assert.equal(countDownloadsByFilter(items).all, 3)
})
