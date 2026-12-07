import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MediaDetectionCoordinator,
  type MediaCandidateInput
} from '../src/main/media/MediaDetectionCoordinator.ts'

function makeCoordinator(): MediaDetectionCoordinator {
  let id = 0

  return new MediaDetectionCoordinator({
    createId: () => `frame-candidate-${++id}`,
    now: () => 123456
  })
}

function input(
  url: string,
  source: MediaCandidateInput['source'],
  frameId: string
): MediaCandidateInput {
  return {
    url,
    kind: 'video',
    source,
    title: 'Course recording',
    protection: 'unknown',
    frameId
  }
}

test('clearing one frame preserves candidates in other frames', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  coordinator.addCandidate(
    'tab-a', generation,
    input('https://cdn.example/a.mp4', 'network', '11:21')
  )

  coordinator.addCandidate(
    'tab-a', generation,
    input('https://cdn.example/b.mp4', 'network', '12:22')
  )

  const before = coordinator.getSnapshot('tab-a')!

  const after = coordinator.clearFrameCandidates(
    'tab-a', generation, '11:21'
  )!

  assert.equal(before.candidates.length, 2)
  assert.equal(after.candidates.length, 1)
  assert.equal(after.revision, before.revision + 1)
})

test('clearing an unknown frame does not increment the revision', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  const before = coordinator.getSnapshot('tab-a')!

  const after = coordinator.clearFrameCandidates(
    'tab-a', generation, '99:99'
  )!

  assert.equal(after.revision, before.revision)
  assert.equal(after.candidates.length, 0)
})

test('frame cleanup rejects stale document generations', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const first =
    coordinator.beginDocumentNavigation('tab-a')!

  coordinator.addCandidate(
    'tab-a', first.generation,
    input('https://cdn.example/a.mp4', 'network', '11:21')
  )

  const second =
    coordinator.beginDocumentNavigation('tab-a')!

  assert.equal(
    coordinator.clearFrameCandidates(
      'tab-a', first.generation, '11:21'
    ),
    null
  )

  assert.equal(second.candidates.length, 0)
})

test('invalid frame identifiers are rejected', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  const result = coordinator.addCandidate(
    'tab-a',
    generation,
    input('https://cdn.example/a.mp4', 'network', 'invalid')
  )

  assert.equal(result, null)
})

test('HTML5 and network observations of the same frame URL merge', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  coordinator.addCandidate(
    'tab-a', generation,
    input('https://cdn.example/video.mp4', 'network', '11:21')
  )

  const result = coordinator.addCandidate(
    'tab-a',
    generation,
    {
      ...input('https://cdn.example/video.mp4', 'html5', '11:21'),
      width: 1280,
      height: 720,
      durationSeconds: 90
    }
  )!

  assert.equal(result.candidates.length, 1)
  assert.equal(result.candidates[0].source, 'html5')
  assert.equal(result.candidates[0].width, 1280)
  assert.equal(result.candidates[0].height, 720)
})

test('the same URL in different frames remains independently attributable', () => {
  const coordinator = makeCoordinator()
  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  coordinator.addCandidate(
    'tab-a', generation,
    input('https://cdn.example/video.mp4', 'network', '11:21')
  )

  const result = coordinator.addCandidate(
    'tab-a', generation,
    input('https://cdn.example/video.mp4', 'network', '12:22')
  )!

  assert.equal(result.candidates.length, 2)
})