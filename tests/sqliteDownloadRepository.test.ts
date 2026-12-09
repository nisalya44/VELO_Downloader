import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'

import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadSecretVault } from '../src/main/downloads/DownloadRepository.ts'
import { SqliteDownloadRepository } from '../src/main/downloads/SqliteDownloadRepository.ts'

class TestVault implements DownloadSecretVault {
  async encrypt(plaintext: string): Promise<string> {
    return `test:v1:${Buffer.from(plaintext, 'utf8').toString('base64')}`
  }

  async decrypt(ciphertext: string): Promise<string> {
    const prefix = 'test:v1:'

    if (!ciphertext.startsWith(prefix)) {
      throw new Error('Invalid test ciphertext')
    }

    return Buffer.from(ciphertext.slice(prefix.length), 'base64').toString('utf8')
  }
}

function makeRecord(overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  return {
    id: 'download-1',
    sourceUrl: 'https://media.example.test/video.mp4?token=velo-private-test',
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

function createTempDirectory(): string {
  return mkdtempSync(join(tmpdir(), 'velo-download-tests-'))
}

test('creates schema and round-trips encrypted download records', async (t) => {
  const directory = createTempDirectory()
  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const databasePath = join(directory, 'velo.sqlite')
  const record = makeRecord()
  const repository = SqliteDownloadRepository.open(databasePath, new TestVault())



  await repository.upsert(record)

  assert.deepEqual(await repository.get(record.id), record)
  assert.deepEqual(await repository.list(), [record])

  await repository.close()

  const databaseBytes = Buffer.concat(
    readdirSync(directory).map((name) => readFileSync(join(directory, name)))
  )

  assert.equal(
    databaseBytes.includes(Buffer.from(record.sourceUrl, 'utf8')),
    false,
    'plaintext source URL must never appear in database files'
  )

  assert.equal(
    databaseBytes.includes(Buffer.from('test:v1:', 'utf8')),
    true,
    'encrypted source URL should be stored'
  )

  const check = new DatabaseSync(databasePath)

  try {
    const version = check.prepare('PRAGMA user_version').get() as {
      user_version: number
    }

    assert.equal(version.user_version, 2)
  } finally {
    check.close()
  }
})

test('upsert updates a record while preserving its original creation time', async (t) => {
  const directory = createTempDirectory()
  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const repository = SqliteDownloadRepository.open(
    join(directory, 'velo.sqlite'),
    new TestVault()
  )



  const original = makeRecord()
  await repository.upsert(original)

  const updated = makeRecord({
    receivedBytes: 800,
    status: 'paused',
    createdAt: 9000,
    updatedAt: 9000
  })

  await repository.upsert(updated)

  const result = await repository.get(original.id)

  assert.ok(result)
  assert.equal(result.receivedBytes, 800)
  assert.equal(result.status, 'paused')
  assert.equal(result.createdAt, original.createdAt)
  assert.equal(result.updatedAt, 9000)
})

test('remove deletes a download record', async (t) => {
  const directory = createTempDirectory()
  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const repository = SqliteDownloadRepository.open(
    join(directory, 'velo.sqlite'),
    new TestVault()
  )



  const record = makeRecord()
  await repository.upsert(record)

  await repository.remove(record.id)

  assert.equal(await repository.get(record.id), null)
  assert.deepEqual(await repository.list(), [])
})

test('serializes concurrent operations without losing records', async (t) => {
  const directory = createTempDirectory()
  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const repository = SqliteDownloadRepository.open(
    join(directory, 'velo.sqlite'),
    new TestVault()
  )



  const records = Array.from({ length: 20 }, (_, index) =>
    makeRecord({
      id: `download-${index}`,
      fileName: `video-${index}.mp4`,
      createdAt: 1000 + index
    })
  )

  await Promise.all(records.map((record) => repository.upsert(record)))

  const stored = await repository.list()

  assert.equal(stored.length, 20)
  assert.equal(new Set(stored.map((record) => record.id)).size, 20)
})

test('rejects invalid records without writing them', async (t) => {
  const directory = createTempDirectory()
  t.after(async () => {
    await repository.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const repository = SqliteDownloadRepository.open(
    join(directory, 'velo.sqlite'),
    new TestVault()
  )



  await assert.rejects(
    repository.upsert(makeRecord({ receivedBytes: -1 })),
    /received byte count/
  )

  assert.deepEqual(await repository.list(), [])
})

test('refuses a database created by a newer application version', (t) => {
  const directory = createTempDirectory()
  t.after(() => rmSync(directory, { recursive: true, force: true }))

  const databasePath = join(directory, 'velo.sqlite')
  const database = new DatabaseSync(databasePath)

  database.exec('PRAGMA user_version = 999')
  database.close()

  assert.throws(
    () => SqliteDownloadRepository.open(databasePath, new TestVault()),
    /newer than supported/
  )
})

test('close drains pending operations and is idempotent', async (t) => {
  const directory = createTempDirectory()
  t.after(() => rmSync(directory, { recursive: true, force: true }))

  const repository = SqliteDownloadRepository.open(
    join(directory, 'velo.sqlite'),
    new TestVault()
  )

  const record = makeRecord()
  const pendingWrite = repository.upsert(record)

  const closing = repository.close()

  assert.equal(repository.close(), closing)

  await pendingWrite
  await closing

  await assert.rejects(
    repository.list(),
    /repository is closed/
  )
})

test('close can retry after a WAL checkpoint failure', async (t) => {
  const directory = createTempDirectory()
  t.after(() => rmSync(directory, { recursive: true, force: true }))

  const repository = SqliteDownloadRepository.open(
    join(directory, 'velo.sqlite'),
    new TestVault()
  )

  const internal = repository as unknown as {
    database: {
      exec: (sql: string) => void
    }
  }

  const database = internal.database
  const originalExec = database.exec.bind(database)
  let failCheckpoint = true

  Object.defineProperty(database, 'exec', {
    configurable: true,
    writable: true,
    value: (sql: string) => {
      if (sql.includes('wal_checkpoint') && failCheckpoint) {
        failCheckpoint = false
        throw new Error('simulated checkpoint failure')
      }

      return originalExec(sql)
    }
  })

  await assert.rejects(
    repository.close(),
    /simulated checkpoint failure/
  )

  await repository.close()

  await assert.rejects(
    repository.list(),
    /repository is closed/
  )
})
