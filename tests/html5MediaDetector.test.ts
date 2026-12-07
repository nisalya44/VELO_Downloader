import { test } from 'node:test'
import assert from 'node:assert/strict'

import { Html5MediaDetector } from '../src/main/media/Html5MediaDetector.ts'
import {
  HTML5_MEDIA_INSPECTION_SCRIPT,
  HTML5_MEDIA_ISOLATED_WORLD_ID
} from '../src/main/media/html5MediaInspection.ts'
import { MediaDetectionCoordinator } from '../src/main/media/MediaDetectionCoordinator.ts'

function inspectionResult() {
  return [
    {
      url: 'https://media.example/video.mp4',
      kind: 'video',
      title: 'Fixture video',
      mimeType: 'video/mp4',
      width: 1920,
      height: 1080,
      durationSeconds: 42
    }
  ]
}

function makeCoordinator() {
  const coordinator = new MediaDetectionCoordinator({
    createId: () => 'candidate-1',
    now: () => 123456
  })

  coordinator.registerTab('tab-a')

  const generation =
    coordinator.beginDocumentNavigation('tab-a')!.generation

  return { coordinator, generation }
}

function makeContents(
  execute: () => Promise<unknown>
) {
  let calls = 0
  let destroyed = false

  return {
    get calls() {
      return calls
    },

    markDestroyed() {
      destroyed = true
    },

    isDestroyed() {
      return destroyed
    },

    async executeJavaScriptInIsolatedWorld(
      worldId: number,
      scripts: Array<{ code: string }>
    ): Promise<unknown> {
      calls += 1

      assert.equal(worldId, HTML5_MEDIA_ISOLATED_WORLD_ID)
      assert.deepEqual(
        scripts,
        [{ code: HTML5_MEDIA_INSPECTION_SCRIPT }]
      )

      return execute()
    }
  }
}

function wait(ms = 15): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

test('detects HTML5 media and stores sanitized candidates', async () => {
  const { coordinator } = makeCoordinator()
  const snapshots: unknown[] = []

  const detector = new Html5MediaDetector(coordinator, {
    debounceMs: 0,
    onSnapshot: (snapshot) => snapshots.push(snapshot)
  })

  const contents = makeContents(
    async () => inspectionResult()
  )

  detector.scheduleInspection('tab-a', contents)

  await wait(20)

  const snapshot = coordinator.getSnapshot('tab-a')!

  assert.equal(contents.calls, 1)
  assert.equal(snapshot.candidates.length, 1)
  assert.equal(snapshot.candidates[0].title, 'Fixture video')
  assert.equal(snapshot.candidates[0].kind, 'video')
  assert.equal(snapshot.candidates[0].width, 1920)
  assert.equal(snapshot.candidates[0].height, 1080)
  assert.equal('url' in snapshot.candidates[0], false)
  assert.equal(snapshots.length, 1)

  detector.dispose()
})

test('debounces repeated inspection requests', async () => {
  const { coordinator } = makeCoordinator()

  const detector = new Html5MediaDetector(coordinator, {
    debounceMs: 10
  })

  const contents = makeContents(
    async () => inspectionResult()
  )

  detector.scheduleInspection('tab-a', contents)
  detector.scheduleInspection('tab-a', contents)
  detector.scheduleInspection('tab-a', contents)

  await wait(40)

  assert.equal(contents.calls, 1)
  assert.equal(
    coordinator.getSnapshot('tab-a')?.candidates.length,
    1
  )

  detector.dispose()
})

test('discards inspection results after tab invalidation and navigation', async () => {
  const { coordinator, generation } = makeCoordinator()

  let resolveExecution!: (value: unknown) => void

  const pending = new Promise<unknown>((resolve) => {
    resolveExecution = resolve
  })

  const contents = makeContents(() => pending)

  const detector = new Html5MediaDetector(coordinator, {
    debounceMs: 0
  })

  detector.scheduleInspection('tab-a', contents)

  await wait(15)
  assert.equal(contents.calls, 1)

  detector.invalidateTab('tab-a')

  const next = coordinator.beginDocumentNavigation('tab-a')!

  resolveExecution(inspectionResult())

  await wait(15)

  assert.equal(next.generation, generation + 1)
  assert.equal(
    coordinator.getSnapshot('tab-a')?.candidates.length,
    0
  )

  detector.dispose()
})

test('rejects pending inspections when document generation changes', async () => {
  const { coordinator } = makeCoordinator()

  const detector = new Html5MediaDetector(coordinator, {
    debounceMs: 10
  })

  const contents = makeContents(
    async () => inspectionResult()
  )

  detector.scheduleInspection('tab-a', contents)

  coordinator.beginDocumentNavigation('tab-a')

  await wait(30)

  assert.equal(contents.calls, 0)
  assert.deepEqual(
    coordinator.getSnapshot('tab-a')?.candidates,
    []
  )

  detector.dispose()
})

test('coalesces requests received while an inspection is in flight', async () => {
  const { coordinator } = makeCoordinator()

  let resolveFirst!: (value: unknown) => void

  const firstExecution = new Promise<unknown>((resolve) => {
    resolveFirst = resolve
  })

  let invocation = 0

  const contents = makeContents(() => {
    invocation += 1

    return invocation === 1
      ? firstExecution
      : Promise.resolve(inspectionResult())
  })

  const detector = new Html5MediaDetector(coordinator, {
    debounceMs: 0
  })

  detector.scheduleInspection('tab-a', contents)

  await wait(15)
  assert.equal(contents.calls, 1)

  // This request arrives while the first execution is still pending.
  detector.scheduleInspection('tab-a', contents)

  await wait(15)

  resolveFirst(inspectionResult())

  await wait(30)

  assert.equal(contents.calls, 2)
  assert.equal(
    coordinator.getSnapshot('tab-a')?.candidates.length,
    1
  )

  detector.dispose()
})

test('closeTab and dispose cancel pending inspection timers', async () => {
  const { coordinator } = makeCoordinator()

  const detector = new Html5MediaDetector(coordinator, {
    debounceMs: 20
  })

  const contents = makeContents(
    async () => inspectionResult()
  )

  detector.scheduleInspection('tab-a', contents)
  detector.closeTab('tab-a')

  await wait(35)

  assert.equal(contents.calls, 0)

  detector.scheduleInspection('tab-a', contents)
  detector.dispose()

  await wait(35)

  assert.equal(contents.calls, 0)
})

test('reports isolated-world execution errors without crashing the detector', async () => {
  const { coordinator } = makeCoordinator()
  const errors: unknown[] = []

  const detector = new Html5MediaDetector(coordinator, {
    debounceMs: 0,
    onError: (_tabId, error) => errors.push(error)
  })

  const contents = makeContents(
    async () => {
      throw new Error('Isolated world unavailable')
    }
  )

  detector.scheduleInspection('tab-a', contents)

  await wait(20)

  assert.equal(contents.calls, 1)
  assert.equal(errors.length, 1)
  assert.equal(
    coordinator.getSnapshot('tab-a')?.candidates.length,
    0
  )

  detector.dispose()
})