import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'

import { parseStages } from '../src/shared/downloads.ts'
import { DownloadManager, type DownloadExecutor } from '../src/main/downloads/DownloadManager.ts'
import { normalizeInterruptedDownloads, toDownloadItemView, type DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadRepository, DownloadSecretVault } from '../src/main/downloads/DownloadRepository.ts'
import { SqliteDownloadRepository } from '../src/main/downloads/SqliteDownloadRepository.ts'
import { plannedStages } from '../src/main/downloads/createCoverExecutor.ts'
import { withCaptions } from '../src/main/extractor/captions.ts'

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
  async list() { return [...this.rows.values()].map((r) => ({ ...r })) }
  async get(id: string) { const r = this.rows.get(id); return r ? { ...r } : null }
  async upsert(record: DownloadRecord) { this.rows.set(record.id, { ...record }) }
  async remove(id: string) { this.rows.delete(id) }
  async close() {}
}

class TestVault implements DownloadSecretVault {
  async encrypt(text: string) { return `test:v1:${Buffer.from(text).toString('base64')}` }
  async decrypt(text: string) { return Buffer.from(text.slice('test:v1:'.length), 'base64').toString() }
}

async function settle(manager: DownloadManager, id: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    const status = manager.get(id)?.status
    if (status === 'completed' || status === 'failed') return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('download did not settle')
}

test('parseStages keeps valid steps and drops anything malformed', () => {
  const stages = parseStages(
    JSON.stringify([
      { id: 'video', state: 'done', message: null },
      { id: 'video', state: 'active' },
      { id: 'captions', state: 'warning', message: 'Late' },
      { id: 'bogus', state: 'done' },
      { id: 'thumbnail', state: 'exploding' },
      'text'
    ])
  )
  assert.deepEqual(stages, [
    { id: 'video', state: 'done', message: null },
    { id: 'captions', state: 'warning', message: 'Late' }
  ])
  assert.deepEqual(parseStages('not json'), [])
  assert.deepEqual(parseStages(null), [])
})

test('plannedStages lists only the steps that were asked for', () => {
  const plain = { sourceUrl: 'https://www.youtube.com/watch?v=abcdefghijk', container: 'mp4' }
  assert.deepEqual(plannedStages(plain, null), ['video'])
  assert.deepEqual(plannedStages(plain, 'https://i.ytimg.com/vi/x/hq.jpg'), ['video', 'thumbnail'])

  const withCaption = {
    sourceUrl: withCaptions(plain.sourceUrl, [{ kind: 'site', lang: 'en', label: 'English' }]),
    container: 'mp4'
  }
  assert.deepEqual(plannedStages(withCaption, null), ['video', 'captions'])
  assert.deepEqual(plannedStages(withCaption, 'https://i.ytimg.com/x.jpg'), ['video', 'captions', 'thumbnail'])
  // A thumbnail cannot be attached to a webm, and a caption-only download is a single step.
  assert.deepEqual(plannedStages({ ...withCaption, container: 'webm' }, 'https://i.ytimg.com/x.jpg'), ['video', 'captions'])
  assert.deepEqual(plannedStages({ ...withCaption, container: 'srt' }, 'https://i.ytimg.com/x.jpg'), ['video'])
})

test('manager shows each step separately and finishes with all of them settled', async () => {
  const repository = new MemoryRepository()
  const seen: string[] = []
  const executor: DownloadExecutor = async (_record, context) => {
    await context.reportStages?.(['video', 'captions', 'thumbnail'])
    await context.reportStage?.({ id: 'video', state: 'done' })
    await context.reportStage?.({ id: 'captions', state: 'active' })
    await context.reportStage?.({ id: 'captions', state: 'warning', message: 'Site is limiting requests.' })
    await context.reportStage?.({ id: 'thumbnail', state: 'active' })
    await context.reportStage?.({ id: 'thumbnail', state: 'done' })
    return { filePath: 'C:/Downloads/video.mp4', receivedBytes: 100, totalBytes: 100, published: true, warning: 'Site is limiting requests.' }
  }
  const manager = new DownloadManager(repository, executor)
  await manager.initialize()
  manager.subscribe((items) => {
    const stages = items[0]?.stages ?? []
    seen.push(stages.map((s) => `${s.id}:${s.state}`).join(','))
  })
  await manager.add(makeRecord())
  await settle(manager, 'download-1')

  assert.ok(seen.includes('video:active,captions:pending,thumbnail:pending'))
  assert.ok(seen.includes('video:done,captions:active,thumbnail:pending'))
  assert.ok(seen.includes('video:done,captions:warning,thumbnail:active'))
  const final = manager.get('download-1')
  assert.deepEqual(final?.stages, [
    { id: 'video', state: 'done', message: null },
    { id: 'captions', state: 'warning', message: 'Site is limiting requests.' },
    { id: 'thumbnail', state: 'done', message: null }
  ])
  assert.deepEqual(repository.rows.get('download-1')?.stages, final?.stages)
})

test('a single-step download shows no steps, and unfinished steps are marked stopped', async () => {
  const repository = new MemoryRepository()
  let call = 0
  const executor: DownloadExecutor = async (_record, context) => {
    call += 1
    await context.reportStages?.(call === 1 ? ['video'] : ['video', 'captions'])
    await context.reportStage?.({ id: 'video', state: 'done' })
    return { filePath: `C:/Downloads/v${call}.mp4`, receivedBytes: 1, totalBytes: 1, published: true, warning: call === 2 ? 'stopped note' : null }
  }
  const manager = new DownloadManager(repository, executor)
  await manager.initialize()
  await manager.add(makeRecord({ id: 'a' }))
  await manager.add(makeRecord({ id: 'b' }))
  await settle(manager, 'a')
  await settle(manager, 'b')
  assert.deepEqual(manager.get('a')?.stages, [])
  const b = manager.get('b')?.stages ?? []
  assert.equal(b.find((s) => s.id === 'video')?.state, 'done')
  assert.equal(b.find((s) => s.id === 'captions')?.state, 'warning')
})

test('interrupted downloads forget their old steps and views never expose undefined', () => {
  const [restored] = normalizeInterruptedDownloads([
    makeRecord({ status: 'downloading', stages: [{ id: 'video', state: 'active', message: null }] })
  ])
  assert.equal(restored?.status, 'queued')
  assert.equal(restored?.stages, undefined)
  assert.deepEqual(toDownloadItemView(makeRecord()).stages, [])
})

test('sqlite stores steps, and a version 1 database upgrades without losing rows', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-stage-tests-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'old.sqlite')

  // A database created by the previous release (version 1, no stages column).
  const old = new DatabaseSync(path)
  old.exec(`CREATE TABLE downloads (
    id TEXT PRIMARY KEY NOT NULL, source_url_encrypted TEXT NOT NULL, file_name TEXT NOT NULL, file_path TEXT,
    partial_path TEXT, thumbnail_url TEXT, resolution TEXT, container TEXT, total_bytes INTEGER,
    received_bytes INTEGER NOT NULL, etag TEXT, last_modified TEXT, accept_ranges INTEGER, status TEXT NOT NULL,
    error_message TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER);
    PRAGMA user_version = 1;`)
  old.prepare(`INSERT INTO downloads (id, source_url_encrypted, file_name, received_bytes, status, created_at, updated_at)
    VALUES ('legacy', ?, 'old.mp4', 5, 'completed', 1, 1)`).run(await new TestVault().encrypt('https://a.test/old.mp4'))
  old.close()

  const repository = SqliteDownloadRepository.open(path, new TestVault())
  const legacy = await repository.get('legacy')
  assert.equal(legacy?.fileName, 'old.mp4')
  assert.equal(legacy?.stages, undefined)

  const stages = [
    { id: 'video' as const, state: 'done' as const, message: null },
    { id: 'captions' as const, state: 'warning' as const, message: 'x' }
  ]
  await repository.upsert(makeRecord({ id: 'new', stages }))
  assert.deepEqual((await repository.get('new'))?.stages, stages)
  await repository.upsert(makeRecord({ id: 'new', stages: undefined }))
  assert.equal((await repository.get('new'))?.stages, undefined)
  await repository.close()
})
