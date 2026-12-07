import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadSecretVault } from '../src/main/downloads/DownloadRepository.ts'
import { JsonDownloadRepository } from '../src/main/downloads/JsonDownloadRepository.ts'
import { recoverInterruptedDownloads } from '../src/main/downloads/DownloadRecovery.ts'

class TestVault implements DownloadSecretVault {
  async encrypt(value: string): Promise<string> {
    return `test:${Buffer.from(value).toString('base64')}`
  }

  async decrypt(value: string): Promise<string> {
    if (!value.startsWith('test:')) throw new Error('Invalid ciphertext')
    return Buffer.from(value.slice(5), 'base64').toString()
  }
}

function makeRecord(
  id: string,
  status: DownloadRecord['status']
): DownloadRecord {
  return {
    id,
    sourceUrl: `https://media.example.test/${id}.mp4`,
    fileName: `${id}.mp4`,
    filePath: null,
    partialPath: `${id}.mp4.part`,
    thumbnailUrl: null,
    resolution: '1080p',
    container: 'mp4',
    totalBytes: 1000,
    receivedBytes: 400,
    etag: '"saved-validator"',
    lastModified: null,
    acceptRanges: true,
    status,
    errorMessage: status === 'failed' ? 'Previous error' : null,
    createdAt: 1000,
    updatedAt: 1500,
    completedAt: status === 'completed' ? 1400 : null
  }
}

test('recovers interrupted jobs and preserves paused and completed jobs', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-recovery-'))
  const repository = await JsonDownloadRepository.open(
    join(directory, 'downloads.json'),
    new TestVault()
  )

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const records = [
    makeRecord('downloading', 'downloading'),
    makeRecord('merging', 'merging'),
    makeRecord('paused', 'paused'),
    makeRecord('completed', 'completed'),
    makeRecord('failed', 'failed'),
    makeRecord('cancelled', 'cancelled')
  ]

  for (const record of records) await repository.upsert(record)

  const report = await recoverInterruptedDownloads(repository, 3000)

  assert.equal(report.scanned, 6)
  assert.deepEqual(report.recoveredIds, ['downloading', 'merging'])
  assert.equal(report.preservedPaused, 1)
  assert.equal(report.preservedCompleted, 1)

  const stored = await repository.list()
  const byId = new Map(stored.map((record) => [record.id, record]))

  assert.equal(byId.get('downloading')?.status, 'queued')
  assert.equal(byId.get('merging')?.status, 'queued')
  assert.equal(byId.get('paused')?.status, 'paused')
  assert.equal(byId.get('completed')?.status, 'completed')
  assert.equal(byId.get('failed')?.status, 'failed')
  assert.equal(byId.get('cancelled')?.status, 'cancelled')

  for (const id of ['downloading', 'merging']) {
    const record = byId.get(id)

    assert.equal(record?.receivedBytes, 400)
    assert.equal(record?.partialPath, `${id}.mp4.part`)
    assert.equal(record?.etag, '"saved-validator"')
    assert.equal(record?.createdAt, 1000)
    assert.equal(record?.updatedAt, 3000)
  }
})

test('recovery is idempotent', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-recovery-'))
  const repository = await JsonDownloadRepository.open(
    join(directory, 'downloads.json'),
    new TestVault()
  )

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  await repository.upsert(makeRecord('active', 'downloading'))

  const first = await recoverInterruptedDownloads(repository, 3000)
  const second = await recoverInterruptedDownloads(repository, 4000)

  assert.deepEqual(first.recoveredIds, ['active'])
  assert.deepEqual(second.recoveredIds, [])
  assert.equal((await repository.get('active'))?.updatedAt, 3000)
})

test('empty repository produces an empty recovery report', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-recovery-'))
  const repository = await JsonDownloadRepository.open(
    join(directory, 'downloads.json'),
    new TestVault()
  )

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const report = await recoverInterruptedDownloads(repository, 3000)

  assert.deepEqual(report, {
    scanned: 0,
    recoveredIds: [],
    preservedPaused: 0,
    preservedCompleted: 0
  })
})

test('rejects invalid recovery timestamps', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velo-recovery-'))
  const repository = await JsonDownloadRepository.open(
    join(directory, 'downloads.json'),
    new TestVault()
  )

  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  await assert.rejects(
    recoverInterruptedDownloads(repository, -1),
    /Invalid recovery timestamp/
  )
})
