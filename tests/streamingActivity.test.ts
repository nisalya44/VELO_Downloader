import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseEmbeddedStreamingActivityRequest
} from '../src/main/media/NetworkMediaDetector.ts'
import {
  MediaDetectionCoordinator
} from '../src/main/media/MediaDetectionCoordinator.ts'

const PLAYBACK_URL =
  'https://rr2.googlevideo.com/videoplayback?source=youtube&c=WEB_EMBEDDED_PLAYER&token=do-not-retain'

test('recognizes the embedded YouTube playback signature', () => {
  const result = parseEmbeddedStreamingActivityRequest({
    url: PLAYBACK_URL,
    resourceType: 'xhr',
    frameId: '21:8'
  })

  assert.deepEqual(result, {
    provider: 'youtube',
    frameId: '21:8'
  })
})

test('returns only safe activity metadata, not the playback URL', () => {
  const result = parseEmbeddedStreamingActivityRequest({
    url: PLAYBACK_URL,
    resourceType: 'xhr',
    frameId: '21:8'
  })

  assert.deepEqual(Object.keys(result ?? {}).sort(), [
    'frameId',
    'provider'
  ])

  assert.equal(
    JSON.stringify(result).includes('token'),
    false
  )
})

test('rejects look-alike hosts and non-YouTube sources', () => {
  const cases = [
    'https://googlevideo.com.evil.example/videoplayback?source=youtube&c=WEB_EMBEDDED_PLAYER',
    'https://evilgooglevideo.com/videoplayback?source=youtube&c=WEB_EMBEDDED_PLAYER',
    'https://cdn.example/videoplayback?source=youtube&c=WEB_EMBEDDED_PLAYER',
    'https://rr2.googlevideo.com/other?source=youtube&c=WEB_EMBEDDED_PLAYER',
    'https://rr2.googlevideo.com/videoplayback?source=other&c=WEB_EMBEDDED_PLAYER',
    'https://rr2.googlevideo.com/videoplayback?source=youtube&c=WEB'
  ]

  for (const url of cases) {
    assert.equal(
      parseEmbeddedStreamingActivityRequest({
        url,
        resourceType: 'xhr',
        frameId: '21:8'
      }),
      null
    )
  }
})

test('rejects unsupported resource types and invalid frame identifiers', () => {
  assert.equal(
    parseEmbeddedStreamingActivityRequest({
      url: PLAYBACK_URL,
      resourceType: 'script',
      frameId: '21:8'
    }),
    null
  )

  assert.equal(
    parseEmbeddedStreamingActivityRequest({
      url: PLAYBACK_URL,
      resourceType: 'xhr',
      frameId: 'invalid'
    }),
    null
  )
})

test('rejects malformed and unsafe playback URLs', () => {
  for (const url of [
    'http://rr2.googlevideo.com/videoplayback?source=youtube&c=WEB_EMBEDDED_PLAYER',
    'file:///videoplayback',
    'not-a-url',
    'https://user:pass@rr2.googlevideo.com/videoplayback?source=youtube&c=WEB_EMBEDDED_PLAYER'
  ]) {
    assert.equal(
      parseEmbeddedStreamingActivityRequest({
        url,
        resourceType: 'xhr',
        frameId: '21:8'
      }),
      null
    )
  }
})

function makeCoordinator(): MediaDetectionCoordinator {
  return new MediaDetectionCoordinator({
    createId: () => 'test-candidate',
    now: () => 1000
  })
}

test('records one sanitized streaming activity for a frame', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  const result = coordinator.recordEmbeddedStreamingActivity(
    'tab-a',
    generation,
    '21:8',
    'youtube'
  )!

  assert.deepEqual(result.streamingActivities, [
    { provider: 'youtube', kind: 'embedded-streaming' }
  ])

  assert.equal(
    JSON.stringify(result).includes('googlevideo'),
    false
  )
})

test('repeated playback requests do not increment the snapshot revision', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  const first = coordinator.recordEmbeddedStreamingActivity(
    'tab-a', generation, '21:8', 'youtube'
  )!

  const second = coordinator.recordEmbeddedStreamingActivity(
    'tab-a', generation, '21:8', 'youtube'
  )!

  assert.equal(second.revision, first.revision)
  assert.equal(second.streamingActivities?.length, 1)
})

test('multiple frames aggregate into one provider activity', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  coordinator.recordEmbeddedStreamingActivity(
    'tab-a', generation, '21:8', 'youtube'
  )

  const first = coordinator.getSnapshot('tab-a')!

  const second = coordinator.recordEmbeddedStreamingActivity(
    'tab-a', generation, '22:9', 'youtube'
  )!

  assert.equal(second.streamingActivities?.length, 1)
  assert.equal(second.revision, first.revision)
})

test('frame navigation removes activity only when its final frame is cleared', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  coordinator.recordEmbeddedStreamingActivity(
    'tab-a', generation, '21:8', 'youtube'
  )

  coordinator.recordEmbeddedStreamingActivity(
    'tab-a', generation, '22:9', 'youtube'
  )

  const before = coordinator.getSnapshot('tab-a')!

  const firstClear = coordinator.clearFrameCandidates(
    'tab-a', generation, '21:8'
  )!

  assert.equal(firstClear.streamingActivities?.length, 1)
  assert.equal(firstClear.revision, before.revision)

  const secondClear = coordinator.clearFrameCandidates(
    'tab-a', generation, '22:9'
  )!

  assert.deepEqual(secondClear.streamingActivities, [])
  assert.equal(secondClear.revision, before.revision + 1)
})

test('main-document navigation clears all streaming activity', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  coordinator.recordEmbeddedStreamingActivity(
    'tab-a', generation, '21:8', 'youtube'
  )

  const next = coordinator.beginDocumentNavigation('tab-a')!

  assert.deepEqual(next.streamingActivities, [])
  assert.equal(next.candidates.length, 0)
})

test('stale generations and invalid frame IDs cannot record activity', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const oldGeneration =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  const current =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  assert.equal(
    coordinator.recordEmbeddedStreamingActivity(
      'tab-a', oldGeneration, '21:8', 'youtube'
    ),
    null
  )

  assert.equal(
    coordinator.recordEmbeddedStreamingActivity(
      'tab-a', current, 'invalid', 'youtube'
    ),
    null
  )

  assert.deepEqual(
    coordinator.getSnapshot('tab-a')!.streamingActivities,
    []
  )
})