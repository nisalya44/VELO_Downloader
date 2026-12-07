import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DownloadManager,
  type DownloadExecutionResult
} from '../src/main/downloads/DownloadManager.ts'
import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadRepository } from '../src/main/downloads/DownloadRepository.ts'

class MemoryDownloadRepository implements DownloadRepository {
  private readonly records = new Map<string, DownloadRecord>()

  async list(): Promise<DownloadRecord[]> {
    return [...this.records.values()].map((record) => ({ ...record }))
  }

  async get(id: string): Promise<DownloadRecord | null> {
    const record = this.records.get(id)
    return record ? { ...record } : null
  }

  async upsert(record: DownloadRecord): Promise<void> {
    this.records.set(record.id, { ...record })
  }

  async remove(id: string): Promise<void> {
    this.records.delete(id)
  }

  async close(): Promise<void> {
    // The manager must not close the repository; the application owns shutdown order.
  }
}

function makeRecord(): DownloadRecord {
  return {
    id: 'contract-download',
    sourceUrl: 'https://download.example.test/file.mp4',
    fileName: 'file.mp4',
    filePath: null,
    partialPath: null,
    thumbnailUrl: null,
    resolution: null,
    container: 'mp4',
    totalBytes: 5000,
    receivedBytes: 0,
    etag: null,
    lastModified: null,
    acceptRanges: null,
    status: 'queued',
    errorMessage: null,
    createdAt: 1000,
    updatedAt: 1000,
    completedAt: null
  }
}

function makeExecutorHarness() {
  const repository = new MemoryDownloadRepository()
  let signalReason: unknown
  let resolveStarted!: () => void
  const started = new Promise<void>((resolve) => {
    resolveStarted = resolve
  })

  const manager = new DownloadManager(repository, async (_record, context) => {
    return new Promise<DownloadExecutionResult>((resolve, reject) => {
      context.signal.addEventListener('abort', () => {
        signalReason = context.signal.reason
        if (signalReason === 'cancel') {
          resolve({
            filePath: 'C:\\VELO-Test-Downloads\\file.mp4',
            partialPath: null
          })
          return
        }

        void context.flushProgress({
          receivedBytes: 1234,
          totalBytes: 5000,
          etag: '"resource-v1"',
          lastModified: null,
          acceptRanges: true,
          filePath: 'C:\\VELO-Test-Downloads\\file.mp4',
          partialPath: 'C:\\VELO-Test-Downloads\\file.mp4.part',
          speedBytesPerSec: null,
          etaSeconds: null
        }).then(() => {
          resolve({
            filePath: 'C:\\VELO-Test-Downloads\\file.mp4',
            partialPath: null,
            receivedBytes: 5000,
            totalBytes: 5000
          })
        }, reject)
      }, { once: true })

      resolveStarted()
    })
  })

  return {
    manager,
    repository,
    started,
    getSignalReason: () => signalReason
  }
}

test('pause aborts with an explicit reason and flushes paths plus the final byte count', async () => {
  const harness = makeExecutorHarness()
  await harness.manager.initialize()
  await harness.manager.add(makeRecord())
  await harness.started

  await harness.manager.pause('contract-download')

  assert.equal(harness.getSignalReason(), 'pause')
  const stored = await harness.repository.get('contract-download')
  assert.ok(stored)
  assert.equal(stored.status, 'paused')
  assert.equal(stored.receivedBytes, 1234)
  assert.equal(stored.filePath, 'C:\\VELO-Test-Downloads\\file.mp4')
  assert.equal(stored.partialPath, 'C:\\VELO-Test-Downloads\\file.mp4.part')
  assert.equal(stored.etag, '"resource-v1"')
  assert.equal(stored.acceptRanges, true)
})

test('shutdown aborts with an explicit reason and persists the recoverable partial checkpoint', async () => {
  const harness = makeExecutorHarness()
  await harness.manager.initialize()
  await harness.manager.add(makeRecord())
  await harness.started

  await harness.manager.shutdown()

  assert.equal(harness.getSignalReason(), 'shutdown')
  const stored = await harness.repository.get('contract-download')
  assert.ok(stored)
  assert.equal(stored.status, 'downloading')
  assert.equal(stored.receivedBytes, 1234)
  assert.equal(stored.partialPath, 'C:\\VELO-Test-Downloads\\file.mp4.part')
})

test('cancel aborts with an explicit reason so the HTTP executor removes its partial file', async () => {
  const harness = makeExecutorHarness()
  await harness.manager.initialize()
  await harness.manager.add(makeRecord())
  await harness.started

  await harness.manager.cancel('contract-download')

  assert.equal(harness.getSignalReason(), 'cancel')
  const stored = await harness.repository.get('contract-download')
  assert.ok(stored)
  assert.equal(stored.status, 'cancelled')
})
