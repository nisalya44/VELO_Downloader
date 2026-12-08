import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseNetworkMediaRequest } from '../src/main/media/NetworkMediaDetector.ts'

test('detects direct video requests with frame identity', () => {
  const result = parseNetworkMediaRequest({
    url: 'https://cdn.example/video.mp4?token=private',
    resourceType: 'media',
    frameId: '17:4'
  })

  assert.ok(result)
  assert.equal(result.kind, 'video')
  assert.equal(result.source, 'network')
  assert.equal(result.container, 'mp4')
  assert.equal(result.frameId, '17:4')
  assert.equal(result.protection, 'unknown')
  assert.equal(result.width, null)
})

test('detects direct audio requests', () => {
  const result = parseNetworkMediaRequest({
    url: 'https://cdn.example/lesson.m4a',
    resourceType: 'media',
    frameId: '17:5'
  })

  assert.ok(result)
  assert.equal(result.kind, 'audio')
  assert.equal(result.source, 'network')
  assert.equal(result.container, 'm4a')
})

test('recognizes HLS manifests requested through XHR', () => {
  const result = parseNetworkMediaRequest({
    url: 'https://cdn.example/course/master.m3u8?token=private',
    resourceType: 'xhr',
    frameId: '17:4'
  })

  assert.ok(result)
  assert.equal(result.kind, 'unknown')
  assert.equal(result.source, 'hls')
  assert.equal(result.container, 'm3u8')
})

test('recognizes MPEG-DASH manifests', () => {
  const result = parseNetworkMediaRequest({
    url: 'https://cdn.example/course/manifest.mpd',
    resourceType: 'other',
    frameId: '17:4'
  })

  assert.ok(result)
  assert.equal(result.kind, 'unknown')
  assert.equal(result.source, 'dash')
  assert.equal(result.container, 'mpd')
})

test('recognizes direct MP4 requests from a child frame', () => {
  const result = parseNetworkMediaRequest({
    url: 'https://media.example/recording.mp4',
    resourceType: 'media',
    frameId: '21:8'
  })

  assert.ok(result)
  assert.equal(result.frameId, '21:8')
  assert.equal(result.source, 'network')
})

test('ignores unrelated and fragmented media resources', () => {
  const ignored = [
    ['https://site.example/app.js', 'script'],
    ['https://site.example/api/lesson', 'xhr'],
    ['https://site.example/video.mp4', 'image'],
    ['https://cdn.example/segment.m4s', 'xhr'],
    ['https://cdn.example/segment.ts', 'other'],
    ['https://cdn.example/opaque', 'media']
  ] as const

  for (const [url, resourceType] of ignored) {
    assert.equal(
      parseNetworkMediaRequest({ url, resourceType }),
      null
    )
  }
})

test('rejects unsafe protocols and embedded credentials', () => {
  const unsafe = [
    'file:///C:/private/video.mp4',
    'javascript:alert(1)',
    'ftp://cdn.example/video.mp4',
    'https://user:password@cdn.example/video.mp4',
    'not-a-url'
  ]

  for (const url of unsafe) {
    assert.equal(
      parseNetworkMediaRequest({ url, resourceType: 'media' }),
      null
    )
  }
})

test('rejects invalid frame identifiers', () => {
  assert.equal(
    parseNetworkMediaRequest({
      url: 'https://cdn.example/video.mp4',
      resourceType: 'media',
      frameId: 'invalid'
    }),
    null
  )

  assert.equal(
    parseNetworkMediaRequest({
      url: 'https://cdn.example/video.mp4',
      resourceType: 'media',
      frameId: '1:2:3'
    }),
    null
  )
})

test('rejects oversized URLs', () => {
  assert.equal(
    parseNetworkMediaRequest({
      url: 'https://cdn.example/' + 'a'.repeat(16_384) + '.mp4',
      resourceType: 'media'
    }),
    null
  )
})
test('ignores YouTube interface sounds', () => {
  assert.equal(
    parseNetworkMediaRequest({ url: 'https://www.youtube.com/s/search/audio/open.mp3', resourceType: 'media' }),
    null
  )
  assert.ok(parseNetworkMediaRequest({ url: 'https://cdn.example/song.mp3', resourceType: 'media' }))
})
