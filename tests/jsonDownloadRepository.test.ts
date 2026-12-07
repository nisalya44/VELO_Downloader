import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadSecretVault } from '../src/main/downloads/DownloadRepository.ts'
import { JsonDownloadRepository } from '../src/main/downloads/JsonDownloadRepository.ts'

class TestVault implements DownloadSecretVault {
  async encrypt(plaintext: string): Promise<string> {
    return `test:v1:${Buffer.from(plaintext).toString('base64')}`
  }

  async decrypt(ciphertext: string): Promise<string> {
    const prefix = 'test:v1:'
    if (!ciphertext.startsWith(prefix)) throw new Error('Invalid ciphertext')
    return Buffer.from(ciphertext.slice(prefix.length), 'base64').toString()
  }
}

function makeRecord(overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  return {
    id: 'download-1',
    sourceUrl: 'https://media.example.test/video.mp4?token=private',
    fileName: 'video.mp4',
    filePath: null,
    partialPath: 'video.mp4.part',
    thumbnailUrl: null,
    resolution: '1080p',
    container: 'mp4',
    totalBytes: 1000,
    receivedBytes: 400,
    etag: '"version-1"',
    lastModified: null,
    acceptRanges: true,
    status: 'queued',
    errorMessage: null,
    createdAt: 1000,
    updatedAt: 1500,
    completedAt: null,
    ...overrides
  }
}

test('persists encrypted records and restores them after reopening', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-json-'))
  const filePath = join(directory, 'downloads.json')
  let repository = await JsonDownloadRepository.open(filePath, new TestVault())

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const record = makeRecord()
  await repository.upsert(record)

  const contents = readFileSync(filePath, 'utf8')

  assert.equal(contents.includes(record.sourceUrl), false)
  assert.ok(contents.includes('sourceUrlEncrypted'))
  assert.ok(contents.includes('test:v1:'))

  await repository.close()
  repository = await JsonDownloadRepository.open(filePath, new TestVault())

  assert.deepEqual(await repository.get(record.id), record)
  assert.deepEqual(await repository.list(), [record])
})

test('sorts records newest first and returns detached copies', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-json-'))
  const repository = await JsonDownloadRepository.open(
    join(directory, 'downloads.json'), new TestVault()
  )

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  await repository.upsert(makeRecord({ id: 'older', createdAt: 100 }))
  await repository.upsert(makeRecord({ id: 'newer', createdAt: 200 }))

  const results = await repository.list()

  assert.deepEqual(results.map((item) => item.id), ['newer', 'older'])

  results[0].fileName = 'modified.mp4'

  assert.equal((await repository.get('newer'))?.fileName, 'video.mp4')
  assert.equal(await repository.get('missing'), null)
})

test('deletes records and persists the deletion', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-json-'))
  const filePath = join(directory, 'downloads.json')
  let repository = await JsonDownloadRepository.open(filePath, new TestVault())

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  await repository.upsert(makeRecord())
  await repository.remove('download-1')

  assert.deepEqual(await repository.list(), [])

  await repository.close()
  repository = await JsonDownloadRepository.open(filePath, new TestVault())

  assert.deepEqual(await repository.list(), [])
})

test('serializes concurrent writes without losing records', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-json-'))
  const repository = await JsonDownloadRepository.open(
    join(directory, 'downloads.json'), new TestVault()
  )

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const records = Array.from({ length: 20 }, (_, index) =>
    makeRecord({
      id: `download-${index}`,
      createdAt: 1000 + index
    })
  )

  await Promise.all(records.map((record) => repository.upsert(record)))

  const stored = await repository.list()

  assert.equal(stored.length, 20)
  assert.equal(new Set(stored.map((record) => record.id)).size, 20)
})

test('preserves original creation time when updating a record', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-json-'))
  const repository = await JsonDownloadRepository.open(
    join(directory, 'downloads.json'), new TestVault()
  )

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  await repository.upsert(makeRecord())

  await repository.upsert(makeRecord({
    receivedBytes: 800,
    status: 'paused',
    createdAt: 9000
  }))

  const updated = await repository.get('download-1')

  assert.equal(updated?.createdAt, 1000)
  assert.equal(updated?.receivedBytes, 800)
  assert.equal(updated?.status, 'paused')
})

test('rejects invalid records without writing them', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-json-'))
  const filePath = join(directory, 'downloads.json')
  const repository = await JsonDownloadRepository.open(filePath, new TestVault())

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  await assert.rejects(
    repository.upsert(makeRecord({ receivedBytes: -1 })),
    /received byte count/
  )

  assert.equal(await repository.get('download-1'), null)
})

test('rejects corrupted documents without overwriting them', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-json-'))
  const filePath = join(directory, 'downloads.json')
  const original = '{"version":999,"records":[]}'

  t.after(() => rmSync(directory, { recursive: true, force: true }))

  writeFileSync(filePath, original, 'utf8')

  await assert.rejects(
    JsonDownloadRepository.open(filePath, new TestVault()),
    /Unsupported or invalid/
  )

  assert.equal(readFileSync(filePath, 'utf8'), original)
})

test('does not leave temporary files after successful writes', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-json-'))
  const filePath = join(directory, 'downloads.json')
  const repository = await JsonDownloadRepository.open(filePath, new TestVault())

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  await repository.upsert(makeRecord())

  assert.deepEqual(readdirSync(directory), ['downloads.json'])
})

test('close waits for pending operations and is idempotent', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-json-'))
  const repository = await JsonDownloadRepository.open(
    join(directory, 'downloads.json'), new TestVault()
  )

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const pending = repository.upsert(makeRecord())
  const closing = repository.close()

  assert.equal(repository.close(), closing)

  await pending
  await closing

  await assert.rejects(repository.list(), /repository is closed/)
})
