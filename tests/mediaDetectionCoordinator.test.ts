import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isNewMainFrameDocumentNavigation,
  MediaDetectionCoordinator,
  normalizeMediaUrl,
  type MediaCandidateInput
} from '../src/main/media/MediaDetectionCoordinator.ts'

function makeCoordinator(maxCandidatesPerTab = 100) {
  let id = 0

  return new MediaDetectionCoordinator({
    createId: () => `candidate-${++id}`,
    now: () => 123456,
    maxCandidatesPerTab
  })
}

function makeCandidate(overrides: Partial<MediaCandidateInput> = {}): MediaCandidateInput {
  return {
    url: 'https://media.example/video.mp4?token=private-secret',
    kind: 'video',
    source: 'html5',
    title: 'Sample video',
    mimeType: 'video/mp4',
    container: 'mp4',
    width: 1920,
    height: 1080,
    durationSeconds: 120,
    sizeBytes: 5000000,
    protection: 'unknown',
    ...overrides
  }
}

test('only main-frame cross-document navigation resets media state', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const started = coordinator.beginDocumentNavigation('tab-a')!

  coordinator.addCandidate(
    'tab-a',
    started.generation,
    makeCandidate()
  )

  assert.equal(
    isNewMainFrameDocumentNavigation({
      isMainFrame: true,
      isSameDocument: true
    }),
    false
  )

  assert.equal(
    isNewMainFrameDocumentNavigation({
      isMainFrame: false,
      isSameDocument: false
    }),
    false
  )

  assert.equal(
    coordinator.getSnapshot('tab-a')?.generation,
    started.generation
  )

  assert.equal(
    coordinator.getSnapshot('tab-a')?.candidates.length,
    1
  )

  assert.equal(
    isNewMainFrameDocumentNavigation({
      isMainFrame: true,
      isSameDocument: false
    }),
    true
  )

  const reset = coordinator.beginDocumentNavigation('tab-a')!

  assert.equal(reset.generation, started.generation + 1)
  assert.deepEqual(reset.candidates, [])
})
test('registers tabs independently and registration is idempotent', () => {
  const coordinator = makeCoordinator()

  assert.deepEqual(coordinator.registerTab('tab-a'), {
    tabId: 'tab-a',
    generation: 0,
    revision: 0,
    candidates: [],
    streamingActivities: []
  })

  coordinator.beginDocumentNavigation('tab-a')
  coordinator.registerTab('tab-b')

  assert.equal(coordinator.getSnapshot('tab-a')?.generation, 1)
  assert.equal(coordinator.getSnapshot('tab-b')?.generation, 0)
  assert.equal(coordinator.registerTab('tab-a')?.generation, 1)
})

test('repeated media detections update existing candidates without creating duplicates', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation = coordinator.beginDocumentNavigation('tab-a')!.generation

  const first = coordinator.addCandidate(
    'tab-a',
    generation,
    makeCandidate()
  )!

  const unchanged = coordinator.addCandidate(
    'tab-a',
    generation,
    makeCandidate()
  )!

  assert.equal(unchanged.candidates.length, 1)
  assert.equal(unchanged.candidates[0].id, first.candidates[0].id)
  assert.equal(unchanged.revision, first.revision)

  const updated = coordinator.addCandidate(
    'tab-a',
    generation,
    makeCandidate({
      title: 'Updated video title',
      durationSeconds: 150
    })
  )!

  assert.equal(updated.candidates.length, 1)
  assert.equal(updated.candidates[0].id, first.candidates[0].id)
  assert.equal(updated.candidates[0].title, 'Updated video title')
  assert.equal(updated.candidates[0].durationSeconds, 150)
  assert.equal(updated.revision, unchanged.revision + 1)
})

test('adds sanitized summaries without exposing sensitive source URLs', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const started = coordinator.beginDocumentNavigation('tab-a')!
  const result = coordinator.addCandidate(
    'tab-a',
    started.generation,
    makeCandidate({ title: '  Sample video  ' })
  )!

  assert.equal(result.candidates.length, 1)
  assert.equal(result.candidates[0].title, 'Sample video')
  assert.equal(result.candidates[0].width, 1920)
  assert.equal(result.candidates[0].height, 1080)
  assert.equal(result.candidates[0].detectedAt, 123456)
  assert.equal('url' in result.candidates[0], false)
  assert.equal('sourceUrl' in result.candidates[0], false)

  const serialized = JSON.stringify(result)
  assert.equal(serialized.includes('private-secret'), false)
  assert.equal(serialized.includes('media.example'), false)
})

test('a new document navigation increments generation and clears old candidates', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const first = coordinator.beginDocumentNavigation('tab-a')!
  coordinator.addCandidate('tab-a', first.generation, makeCandidate())

  const second = coordinator.beginDocumentNavigation('tab-a')!

  assert.equal(second.generation, first.generation + 1)
  assert.equal(second.revision, first.revision + 2)
  assert.deepEqual(second.candidates, [])
})

test('rejects results from a previous document generation', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const first = coordinator.beginDocumentNavigation('tab-a')!
  coordinator.beginDocumentNavigation('tab-a')

  assert.equal(
    coordinator.addCandidate('tab-a', first.generation, makeCandidate()),
    null
  )
})

test('renderer invalidation increments generation and clears candidates', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const started = coordinator.beginDocumentNavigation('tab-a')!
  coordinator.addCandidate('tab-a', started.generation, makeCandidate())

  const invalidated = coordinator.invalidateDocument('tab-a')!

  assert.equal(invalidated.generation, started.generation + 1)
  assert.deepEqual(invalidated.candidates, [])
})

test('main-process accessor returns the source URL only for the correct tab and generation', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')
  coordinator.registerTab('tab-b')

  const generation = coordinator.beginDocumentNavigation('tab-a')!.generation
  const sourceUrl = 'https://media.example/video.mp4?token=private-secret'

  const snapshot = coordinator.addCandidate(
    'tab-a',
    generation,
    makeCandidate({ url: sourceUrl })
  )!

  const candidateId = snapshot.candidates[0].id

  assert.equal(
    coordinator.getSourceUrlForMainProcess('tab-a', generation, candidateId),
    sourceUrl
  )

  assert.equal(
    coordinator.getSourceUrlForMainProcess('tab-b', generation, candidateId),
    null
  )

  assert.equal(
    coordinator.getSourceUrlForMainProcess('tab-a', generation + 1, candidateId),
    null
  )

  assert.equal(
    coordinator.getSourceUrlForMainProcess('tab-a', generation, 'missing-candidate'),
    null
  )

  assert.equal(
    JSON.stringify(snapshot).includes('private-secret'),
    false
  )
})

test('source URL lookup becomes unavailable after navigation, tab closure and disposal', () => {
  const coordinator = makeCoordinator()

  coordinator.registerTab('tab-a')

  const firstGeneration = coordinator.beginDocumentNavigation('tab-a')!.generation

  const first = coordinator.addCandidate(
    'tab-a',
    firstGeneration,
    makeCandidate()
  )!

  const firstId = first.candidates[0].id

  coordinator.beginDocumentNavigation('tab-a')

  assert.equal(
    coordinator.getSourceUrlForMainProcess('tab-a', firstGeneration, firstId),
    null
  )

  const currentGeneration = coordinator.getSnapshot('tab-a')!.generation

  const second = coordinator.addCandidate(
    'tab-a',
    currentGeneration,
    makeCandidate()
  )!

  const secondId = second.candidates[0].id

  coordinator.closeTab('tab-a')

  assert.equal(
    coordinator.getSourceUrlForMainProcess('tab-a', currentGeneration, secondId),
    null
  )

  coordinator.registerTab('tab-b')

  const tabBGeneration = coordinator.beginDocumentNavigation('tab-b')!.generation

  const third = coordinator.addCandidate(
    'tab-b',
    tabBGeneration,
    makeCandidate()
  )!

  const thirdId = third.candidates[0].id

  coordinator.dispose()

  assert.equal(
    coordinator.getSourceUrlForMainProcess('tab-b', tabBGeneration, thirdId),
    null
  )
})

test('removes candidates only for the correct tab and generation', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')
  coordinator.registerTab('tab-b')

  const started = coordinator.beginDocumentNavigation('tab-a')!
  const added = coordinator.addCandidate(
    'tab-a',
    started.generation,
    makeCandidate()
  )!

  const candidateId = added.candidates[0].id

  assert.equal(
    coordinator.removeCandidate('tab-b', 0, candidateId),
    null
  )
  assert.equal(
    coordinator.removeCandidate('tab-a', started.generation + 1, candidateId),
    null
  )

  const removed = coordinator.removeCandidate(
    'tab-a',
    started.generation,
    candidateId
  )!

  assert.deepEqual(removed.candidates, [])
})

test('rejects unsafe protocols and URLs containing embedded credentials', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation = coordinator.beginDocumentNavigation('tab-a')!.generation

  const unsafeUrls = [
    'javascript:alert(1)',
    'file:///C:/private/video.mp4',
    'data:video/mp4;base64,AAAA',
    'ftp://media.example/video.mp4',
    'https://user:secret@media.example/video.mp4'
  ]

  for (const url of unsafeUrls) {
    assert.equal(
      coordinator.addCandidate(
        'tab-a',
        generation,
        makeCandidate({ url })
      ),
      null,
      `Expected unsafe URL to be rejected: ${url}`
    )
  }
})

test('allows blob URLs for HTML5 inspection but not network detection', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation = coordinator.beginDocumentNavigation('tab-a')!.generation
  const blobUrl = 'blob:https://media.example/12345678'

  assert.equal(
    coordinator.addCandidate(
      'tab-a',
      generation,
      makeCandidate({ url: blobUrl, source: 'network' })
    ),
    null
  )

  assert.notEqual(
    coordinator.addCandidate(
      'tab-a',
      generation,
      makeCandidate({ url: blobUrl, source: 'html5' })
    ),
    null
  )
})

test('rejects null, undefined and malformed candidate objects without throwing', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation = coordinator.beginDocumentNavigation('tab-a')!.generation

  assert.doesNotThrow(() => {
    coordinator.addCandidate('tab-a', generation, null as never)
    coordinator.addCandidate('tab-a', generation, undefined as never)
    coordinator.addCandidate('tab-a', generation, { url: 42 } as never)
  })

  assert.equal(
    coordinator.addCandidate('tab-a', generation, null as never),
    null
  )
})

test('bounds and validates untrusted metadata', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const started = coordinator.beginDocumentNavigation('tab-a')!
  const result = coordinator.addCandidate(
    'tab-a',
    started.generation,
    makeCandidate({
      title: 'T'.repeat(600),
      width: 100000,
      height: -1,
      durationSeconds: Number.NaN,
      sizeBytes: -10
    })
  )!

  assert.equal(result.candidates[0].title?.length, 512)
  assert.equal(result.candidates[0].width, null)
  assert.equal(result.candidates[0].height, null)
  assert.equal(result.candidates[0].durationSeconds, null)
  assert.equal(result.candidates[0].sizeBytes, null)
})

test('rejects oversized source URLs and enforces the per-tab candidate limit', () => {
  const coordinator = makeCoordinator(1)
  coordinator.registerTab('tab-a')

  const started = coordinator.beginDocumentNavigation('tab-a')!

  assert.equal(
    coordinator.addCandidate(
      'tab-a',
      started.generation,
      makeCandidate({ url: 'x'.repeat(20000) })
    ),
    null
  )

  assert.notEqual(
    coordinator.addCandidate('tab-a', started.generation, makeCandidate()),
    null
  )

  // A different media URL must be rejected when the tab is already full.
  assert.equal(
    coordinator.addCandidate(
      'tab-a',
      started.generation,
      makeCandidate({
        url: 'https://media.example/another-video.mp4'
      })
    ),
    null
  )
})

test('returned snapshots are detached from internal candidate state', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const started = coordinator.beginDocumentNavigation('tab-a')!
  const result = coordinator.addCandidate(
    'tab-a',
    started.generation,
    makeCandidate()
  )!

  result.candidates[0].title = 'Renderer modification'

  assert.equal(
    coordinator.getSnapshot('tab-a')?.candidates[0].title,
    'Sample video'
  )
})

test('closing tabs and disposing the coordinator are safe and idempotent', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  coordinator.closeTab('tab-a')
  coordinator.closeTab('tab-a')

  assert.equal(coordinator.getSnapshot('tab-a'), null)

  coordinator.registerTab('tab-b')
  coordinator.dispose()
  coordinator.dispose()

  assert.equal(coordinator.getSnapshot('tab-b'), null)
  assert.equal(coordinator.registerTab('tab-c'), null)
})
test('the same file requested in different byte ranges is one candidate with a whole-file address', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-1')
  const base = 'https://scontent.example/v/video.mp4?oh=abc&oe=1'
  const first = coordinator.addCandidate('tab-1', 0, makeCandidate({ url: `${base}&bytestart=0&byteend=999`, source: 'network' }))
  const second = coordinator.addCandidate('tab-1', 0, makeCandidate({ url: `${base}&bytestart=1000&byteend=1999`, source: 'network' }))
  assert.equal(first?.candidates.length, 1)
  assert.equal(second?.candidates.length, 1)
  assert.equal(normalizeMediaUrl(`${base}&bytestart=5`), base)
  assert.equal(normalizeMediaUrl('blob:https://example.com/abc'), 'blob:https://example.com/abc')
})
