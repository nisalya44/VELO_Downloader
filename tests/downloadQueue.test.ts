import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_MAX_CONCURRENT_DOWNLOADS,
  DownloadQueue,
  MAX_CONCURRENT_DOWNLOADS
} from '../src/main/downloads/DownloadQueue.ts'

test('uses a conservative default concurrency limit', () => {
  const queue = new DownloadQueue()

  assert.equal(queue.maxConcurrent, DEFAULT_MAX_CONCURRENT_DOWNLOADS)
  assert.equal(queue.availableSlots, DEFAULT_MAX_CONCURRENT_DOWNLOADS)
})

test('starts queued downloads in FIFO order and respects the concurrency limit', () => {
  const queue = new DownloadQueue(2)

  assert.equal(queue.enqueue('first'), true)
  assert.equal(queue.enqueue('second'), true)
  assert.equal(queue.enqueue('third'), true)

  assert.equal(queue.claimNext(), 'first')
  assert.equal(queue.claimNext(), 'second')
  assert.equal(queue.claimNext(), null)
  assert.deepEqual(queue.snapshot(), {
    pendingIds: ['third'],
    activeIds: ['first', 'second'],
    maxConcurrent: 2
  })
})

test('does not enqueue an ID more than once while pending or active', () => {
  const queue = new DownloadQueue(1)

  assert.equal(queue.enqueue('duplicate'), true)
  assert.equal(queue.enqueue('duplicate'), false)
  assert.equal(queue.claimNext(), 'duplicate')
  assert.equal(queue.enqueue('duplicate'), false)
  assert.equal(queue.pendingCount, 0)
  assert.equal(queue.activeCount, 1)
})

test('removes pending items without releasing active jobs', () => {
  const queue = new DownloadQueue(1)
  queue.enqueue('active')
  queue.enqueue('remove-me')
  queue.enqueue('keep-me')

  assert.equal(queue.claimNext(), 'active')
  assert.equal(queue.removePending('remove-me'), true)
  assert.equal(queue.removePending('remove-me'), false)
  assert.equal(queue.removePending('active'), false)
  assert.equal(queue.isActive('active'), true)
  assert.deepEqual(queue.snapshot().pendingIds, ['keep-me'])
})

test('releasing a worker slot allows the next FIFO item to start', () => {
  const queue = new DownloadQueue(1)
  queue.enqueue('first')
  queue.enqueue('second')

  assert.equal(queue.claimNext(), 'first')
  assert.equal(queue.release('unknown'), false)
  assert.equal(queue.release('first'), true)
  assert.equal(queue.release('first'), false)
  assert.equal(queue.claimNext(), 'second')
})

test('increasing concurrency makes additional queued work eligible immediately', () => {
  const queue = new DownloadQueue(1)
  queue.enqueue('first')
  queue.enqueue('second')

  assert.equal(queue.claimNext(), 'first')
  queue.setMaxConcurrent(2)
  assert.equal(queue.availableSlots, 1)
  assert.equal(queue.claimNext(), 'second')
})

test('lowering concurrency does not interrupt active work or exceed the new limit', () => {
  const queue = new DownloadQueue(2)
  queue.enqueue('first')
  queue.enqueue('second')
  queue.enqueue('third')

  assert.equal(queue.claimNext(), 'first')
  assert.equal(queue.claimNext(), 'second')
  queue.setMaxConcurrent(1)

  assert.equal(queue.activeCount, 2)
  assert.equal(queue.availableSlots, 0)
  assert.equal(queue.claimNext(), null)

  queue.release('first')
  assert.equal(queue.claimNext(), null)
  queue.release('second')
  assert.equal(queue.claimNext(), 'third')
})

test('snapshot arrays cannot mutate internal queue state', () => {
  const queue = new DownloadQueue(2)
  queue.enqueue('first')
  queue.enqueue('second')

  const snapshot = queue.snapshot()
  snapshot.pendingIds.length = 0
  snapshot.activeIds.push('fabricated')

  assert.deepEqual(queue.snapshot(), {
    pendingIds: ['first', 'second'],
    activeIds: [],
    maxConcurrent: 2
  })
})

test('rejects invalid IDs and concurrency values', () => {
  const queue = new DownloadQueue()

  assert.throws(() => queue.enqueue(''), TypeError)
  assert.throws(() => queue.enqueue('   '), TypeError)
  assert.throws(() => queue.removePending(''), TypeError)
  assert.throws(() => queue.release(''), TypeError)

  for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_CONCURRENT_DOWNLOADS + 1]) {
    assert.throws(() => new DownloadQueue(invalid), RangeError)
    assert.throws(() => queue.setMaxConcurrent(invalid), RangeError)
  }
})
