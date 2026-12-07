import { test } from 'node:test'
import assert from 'node:assert/strict'
import { useMediaStore } from '../src/renderer/src/stores/mediaStore.ts'
import type {
  MediaCandidateSummary,
  MediaDetectionSnapshot
} from '../src/shared/media'

function candidate(tabId: string, id = 'candidate-1'): MediaCandidateSummary {
  return {
    id,
    tabId,
    kind: 'video',
    source: 'html5',
    title: 'Sample video',
    mimeType: 'video/mp4',
    container: 'mp4',
    width: 1920,
    height: 1080,
    durationSeconds: 120,
    sizeBytes: null,
    protection: 'unknown',
    detectedAt: 123456
  }
}

function snapshot(
  tabId: string,
  generation: number,
  revision: number,
  candidates: MediaCandidateSummary[] = []
): MediaDetectionSnapshot {
  return { tabId, generation, revision, candidates }
}

function reset(): void {
  useMediaStore.setState({ snapshotsByTabId: {} })
}

test('starts with no media snapshots', () => {
  reset()
  assert.deepEqual(useMediaStore.getState().snapshotsByTabId, {})
})

test('stores snapshots independently for each tab', () => {
  reset()

  const first = snapshot('tab-a', 1, 1, [candidate('tab-a')])
  const second = snapshot('tab-b', 2, 3, [candidate('tab-b', 'candidate-2')])

  useMediaStore.getState().applySnapshot(first)
  useMediaStore.getState().applySnapshot(second)

  const stored = useMediaStore.getState().snapshotsByTabId

  assert.deepEqual(stored['tab-a'], first)
  assert.deepEqual(stored['tab-b'], second)
  assert.equal(Object.keys(stored).length, 2)
})

test('ignores stale generations and lower revisions', () => {
  reset()

  const latest = snapshot('tab-a', 4, 8, [candidate('tab-a')])

  useMediaStore.getState().applySnapshot(latest)
  useMediaStore.getState().applySnapshot(snapshot('tab-a', 3, 99))
  useMediaStore.getState().applySnapshot(snapshot('tab-a', 4, 7))

  assert.deepEqual(
    useMediaStore.getState().snapshotsByTabId['tab-a'],
    latest
  )
})

test('a newer document generation clears candidates from the previous document', () => {
  reset()

  useMediaStore.getState().applySnapshot(
    snapshot('tab-a', 2, 5, [candidate('tab-a')])
  )

  const resetSnapshot = snapshot('tab-a', 3, 6, [])

  useMediaStore.getState().applySnapshot(resetSnapshot)

  assert.deepEqual(
    useMediaStore.getState().snapshotsByTabId['tab-a'],
    resetSnapshot
  )
})

test('retainTabs removes snapshots belonging to closed tabs only', () => {
  reset()

  useMediaStore.getState().applySnapshot(snapshot('tab-a', 1, 1))
  useMediaStore.getState().applySnapshot(snapshot('tab-b', 1, 1))
  useMediaStore.getState().applySnapshot(snapshot('tab-c', 1, 1))

  useMediaStore.getState().retainTabs(['tab-a', 'tab-c'])

  assert.deepEqual(
    Object.keys(useMediaStore.getState().snapshotsByTabId).sort(),
    ['tab-a', 'tab-c']
  )
})

test('media summaries contain no raw source URL field', () => {
  reset()

  useMediaStore.getState().applySnapshot(
    snapshot('tab-a', 1, 1, [candidate('tab-a')])
  )

  const stored = useMediaStore.getState().snapshotsByTabId['tab-a']
  const storedCandidate = stored.candidates[0] as unknown as Record<string, unknown>

  assert.equal(Object.hasOwn(storedCandidate, 'sourceUrl'), false)
  assert.equal(Object.hasOwn(storedCandidate, 'url'), false)
})