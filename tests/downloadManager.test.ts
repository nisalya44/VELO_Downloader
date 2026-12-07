import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DownloadManager, type DownloadExecutionContext, type DownloadExecutionResult } from '../src/main/downloads/DownloadManager.ts'
import { DownloadQueue } from '../src/main/downloads/DownloadQueue.ts'
import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadRepository } from '../src/main/downloads/DownloadRepository.ts'

function makeRecord(overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  return {
    id: 'download-1',
    sourceUrl: 'https://cdn.example.test/video.mp4',
    fileName: 'video.mp4',
    filePath: null,
    partialPath: 'video.mp4.part',
    thumbnailUrl: null,
    resolution: null,
    container: 'mp4',
    totalBytes: 100,
    receivedBytes: 0,
    etag: null,
    lastModified: null,
    acceptRanges: null,
    status: 'queued',
    errorMessage: null,
    createdAt: 1000,
    updatedAt: 1000,
    completedAt: null,
    ...overrides
  }
}

class MemoryRepository implements DownloadRepository {
  readonly rows = new Map<string, DownloadRecord>()
  closed = false
  writes = 0

  constructor(initial: DownloadRecord[] = []) {
    for (const record of initial) this.rows.set(record.id, { ...record })
  }

  async list(): Promise<DownloadRecord[]> {
    return [...this.rows.values()].map((record) => ({ ...record }))
  }

  async get(id: string): Promise<DownloadRecord | null> {
    const record = this.rows.get(id)
    return record ? { ...record } : null
  }

  async upsert(record: DownloadRecord): Promise<void> {
    this.writes += 1
    this.rows.set(record.id, { ...record })
  }

  async remove(id: string): Promise<void> {
    this.rows.delete(id)
  }

  async close(): Promise<void> {
    this.closed = true
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const completed = (filePath = 'C:/Downloads/video.mp4'): DownloadExecutionResult => ({
  filePath,
  receivedBytes: 100,
  totalBytes: 100,
  acceptRanges: true
})

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for manager state.')
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
}

test('requires initialize before listing or adding downloads', async () => {
  const manager = new DownloadManager(new MemoryRepository(), async () => completed())
  assert.throws(() => manager.list(), { code: 'NOT_INITIALIZED' })
  await assert.rejects(manager.add(makeRecord()), { code: 'NOT_INITIALIZED' })
})

test('initializes from storage and recovers interrupted records into the queue', async () => {
  const repository = new MemoryRepository([
    makeRecord({ id: 'active', status: 'downloading', receivedBytes: 44 }),
    makeRecord({ id: 'joining', status: 'merging', receivedBytes: 50 }),
    makeRecord({ id: 'paused', status: 'paused' }),
    makeRecord({ id: 'done', status: 'completed' })
  ])
  const started: string[] = []
  const gate = deferred<DownloadExecutionResult>()
  const manager = new DownloadManager(repository, async (record) => {
    started.push(record.id)
    return gate.promise
  }, { now: () => 2000 })

  await manager.initialize()
  await waitFor(() => started.length === 2)

  assert.deepEqual(started.sort(), ['active', 'joining'])
  assert.equal(repository.rows.get('active')?.receivedBytes, 44)
  assert.equal(repository.rows.get('active')?.status, 'downloading')
  assert.equal(manager.get('paused')?.status, 'paused')
  assert.equal(manager.get('done')?.status, 'completed')
  gate.resolve(completed())
  await waitFor(() => manager.get('active')?.status === 'completed' && manager.get('joining')?.status === 'completed')
})

test('adds a queued record, executes it, persists completion and exposes only the renderer view', async () => {
  const repository = new MemoryRepository()
  const gate = deferred<DownloadExecutionResult>()
  const manager = new DownloadManager(repository, async () => gate.promise, { now: () => 3000 })
  await manager.initialize()

  const item = await manager.add(makeRecord({ sourceUrl: 'https://cdn.example.test/file.mp4?secret=hidden' }))
  assert.equal(item.id, 'download-1')
  assert.equal(item.status, 'downloading')
  gate.resolve(completed())
  await waitFor(() => manager.get('download-1')?.status === 'completed')

  const view = manager.get('download-1')!
  assert.equal(view.filePath, 'C:/Downloads/video.mp4')
  assert.equal(view.receivedBytes, 100)
  assert.equal('sourceUrl' in view, false)
  assert.equal('etag' in view, false)
  assert.equal(repository.rows.get('download-1')?.status, 'completed')
})

test('rejects duplicate IDs and unsafe source URLs', async () => {
  const manager = new DownloadManager(new MemoryRepository(), async () => completed())
  await manager.initialize()
  const gate = deferred<DownloadExecutionResult>()
  // Keep the first job occupied so duplicate detection is deterministic.
  const busyManager = new DownloadManager(new MemoryRepository(), async () => gate.promise)
  await busyManager.initialize()
  await busyManager.add(makeRecord())
  await waitFor(() => busyManager.get('download-1')?.status === 'downloading')
  await assert.rejects(busyManager.add(makeRecord()), { code: 'DUPLICATE_ID' })
  await assert.rejects(manager.add(makeRecord({ sourceUrl: 'file:///etc/passwd' })), { code: 'INVALID_RECORD' })
  await assert.rejects(manager.add(makeRecord({ sourceUrl: 'https://user:pass@example.test/file' })), { code: 'INVALID_RECORD' })
  gate.resolve(completed())
})

test('pause of a queued item removes it from the pending queue', async () => {
  const repository = new MemoryRepository()
  const manager = new DownloadManager(repository, async (_record, context) => {
    await new Promise<void>((resolve) => context.signal.addEventListener('abort', () => resolve(), { once: true }))
    throw new Error('aborted')
  }, { queue: new DownloadQueue(1) })
  await manager.initialize()
  await manager.add(makeRecord({ id: 'first' }))
  await waitFor(() => manager.get('first')?.status === 'downloading')
  await manager.add(makeRecord({ id: 'second' }))
  await manager.pause('second')
  assert.equal(manager.get('second')?.status, 'paused')
  assert.deepEqual(manager.queueSnapshot.pendingIds, [])
  await manager.shutdown()
})

test('pause aborts active work and persists paused status', async () => {
  const repository = new MemoryRepository()
  const manager = new DownloadManager(repository, async (_record, context) => {
    await new Promise<void>((resolve) => context.signal.addEventListener('abort', () => resolve(), { once: true }))
    throw new Error('aborted')
  })
  await manager.initialize()
  await manager.add(makeRecord())
  await waitFor(() => manager.get('download-1')?.status === 'downloading')
  await manager.pause('download-1')
  assert.equal(manager.get('download-1')?.status, 'paused')
  assert.equal(repository.rows.get('download-1')?.status, 'paused')
})

test('resume and retry return eligible records to the FIFO queue', async () => {
  const repository = new MemoryRepository([
    makeRecord({ id: 'paused', status: 'paused' }),
    makeRecord({ id: 'failed', status: 'failed', errorMessage: 'network error' })
  ])
  const started: string[] = []
  const manager = new DownloadManager(repository, async (record, context) => {
    started.push(record.id)
    await new Promise<void>((resolve) => context.signal.addEventListener('abort', () => resolve(), { once: true }))
    throw new Error('aborted')
  })
  await manager.initialize()
  await manager.resume('paused')
  await manager.retry('failed')
  await waitFor(() => started.length === 2)
  assert.deepEqual(started, ['paused', 'failed'])
  assert.equal(manager.get('failed')?.errorMessage, null)
  await manager.shutdown()
})

test('cancel marks an active item cancelled and prevents a late successful result', async () => {
  const repository = new MemoryRepository()
  const gate = deferred<DownloadExecutionResult>()
  const manager = new DownloadManager(repository, async () => gate.promise)
  await manager.initialize()
  await manager.add(makeRecord())
  await waitFor(() => manager.get('download-1')?.status === 'downloading')
  const cancel = manager.cancel('download-1')
  gate.resolve(completed())
  await cancel
  assert.equal(manager.get('download-1')?.status, 'cancelled')
})

test('progress checkpoints persist validators and expose speed and ETA', async () => {
  const repository = new MemoryRepository()
  const gate = deferred<DownloadExecutionResult>()
  const reported = deferred<void>()
  const manager = new DownloadManager(repository, async (_record, context: DownloadExecutionContext) => {
    await context.reportProgress({
      receivedBytes: 25,
      totalBytes: 100,
      etag: '"v1"',
      acceptRanges: true,
      speedBytesPerSec: 10,
      etaSeconds: 8
    })
    reported.resolve()
    return gate.promise
  })
  await manager.initialize()
  await manager.add(makeRecord())
  await reported.promise
  assert.equal(repository.rows.get('download-1')?.receivedBytes, 25)
  assert.equal(repository.rows.get('download-1')?.etag, '"v1"')
  assert.equal(manager.get('download-1')?.speedBytesPerSec, 10)
  assert.equal(manager.get('download-1')?.etaSeconds, 8)
  gate.resolve(completed())
  await waitFor(() => manager.get('download-1')?.status === 'completed')
  await manager.shutdown()
})

test('sanitizes source URLs from renderer-visible error messages', async () => {
  const repository = new MemoryRepository()
  const manager = new DownloadManager(repository, async () => {
    throw new Error('Request failed for https://cdn.example.test/video.mp4?token=secret')
  })
  await manager.initialize()
  await manager.add(makeRecord())
  await waitFor(() => manager.get('download-1')?.status === 'failed')
  assert.equal(manager.get('download-1')?.errorMessage?.includes('token=secret'), false)
  assert.equal(manager.get('download-1')?.errorMessage?.includes('[source URL]'), true)
})

test('shutdown aborts active work and leaves records recoverable as interrupted', async () => {
  const repository = new MemoryRepository()
  const manager = new DownloadManager(repository, async (_record, context) => {
    await new Promise<void>((resolve) => context.signal.addEventListener('abort', () => resolve(), { once: true }))
    throw new Error('aborted')
  })
  await manager.initialize()
  await manager.add(makeRecord())
  await waitFor(() => manager.get('download-1')?.status === 'downloading')
  await manager.shutdown()
  assert.equal(repository.rows.get('download-1')?.status, 'downloading')
  await assert.rejects(manager.add(makeRecord({ id: 'later' })), { code: 'SHUTTING_DOWN' })
})

test('remove deletes queued and completed records from memory and storage', async () => {
  const repository = new MemoryRepository([
    makeRecord({ id: 'queued' }),
    makeRecord({ id: 'complete', status: 'completed', filePath: 'C:/Downloads/done.mp4' })
  ])
  const manager = new DownloadManager(repository, async () => completed())
  await manager.initialize()
  await waitFor(() => manager.get('queued')?.status === 'completed')
  await manager.remove('queued')
  await manager.remove('complete')
  assert.equal(manager.get('queued'), null)
  assert.equal(manager.get('complete'), null)
  assert.equal(await repository.get('queued'), null)
  assert.equal(await repository.get('complete'), null)
})

test('listener failures do not break download execution and unsubscribe works', async () => {
  const manager = new DownloadManager(new MemoryRepository(), async () => completed())
  await manager.initialize()
  let calls = 0
  const unsubscribe = manager.subscribe(() => { calls += 1 })
  manager.subscribe(() => { throw new Error('renderer listener failed') })
  await manager.add(makeRecord())
  await waitFor(() => manager.get('download-1')?.status === 'completed')
  const before = calls
  unsubscribe()
  await manager.add(makeRecord({ id: 'second' }))
  await waitFor(() => manager.get('second')?.status === 'completed')
  assert.equal(calls, before)
})
