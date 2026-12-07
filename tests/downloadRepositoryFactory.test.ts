import assert from 'node:assert/strict'
import { mkdirSync, existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadRepository, DownloadSecretVault } from '../src/main/downloads/DownloadRepository.ts'
import { JsonDownloadRepository } from '../src/main/downloads/JsonDownloadRepository.ts'
import { createDownloadRepository } from '../src/main/downloads/createDownloadRepository.ts'

class TestVault implements DownloadSecretVault {
  async encrypt(value: string): Promise<string> {
    return `test:${Buffer.from(value).toString('base64')}`
  }

  async decrypt(value: string): Promise<string> {
    if (!value.startsWith('test:')) throw new Error('Invalid ciphertext')
    return Buffer.from(value.slice(5), 'base64').toString()
  }
}

function makeRecord(): DownloadRecord {
  return {
    id: 'factory-test',
    sourceUrl: 'https://media.example.test/video.mp4?token=secret',
    fileName: 'video.mp4',
    filePath: null,
    partialPath: 'video.mp4.part',
    thumbnailUrl: null,
    resolution: null,
    container: 'mp4',
    totalBytes: null,
    receivedBytes: 100,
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

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'velo-factory-'))

  return {
    directory,
    databasePath: join(directory, 'data', 'velo.sqlite'),
    jsonPath: join(directory, 'fallback', 'downloads.json')
  }
}

test('new installation selects SQLite', async (t) => {
  const paths = setup()
  const handles: DownloadRepository[] = []

  t.after(async () => {
    for (const handle of handles) await handle.close()
    rmSync(paths.directory, { recursive: true, force: true })
  })

  const result = await createDownloadRepository({
    ...paths,
    vault: new TestVault()
  })

  handles.push(result.repository)

  assert.equal(result.backend, 'sqlite')
  assert.equal(result.fallbackReason, undefined)
  assert.equal(existsSync(paths.databasePath), true)

  await result.repository.upsert(makeRecord())
  assert.equal((await result.repository.list()).length, 1)

  await result.repository.close()

  const reopened = await createDownloadRepository({
    ...paths,
    vault: new TestVault()
  })

  handles.push(reopened.repository)

  assert.equal(reopened.backend, 'sqlite')
  assert.equal((await reopened.repository.list()).length, 1)
})

test('new SQLite failure falls back to JSON without leaving SQLite artifacts', async (t) => {
  const paths = setup()

  t.after(() => rmSync(paths.directory, { recursive: true, force: true }))

  const result = await createDownloadRepository({
    ...paths,
    vault: new TestVault(),
    openSqlite: () => {
      throw new Error('SQLite unavailable')
    }
  })

  t.after(() => result.repository.close())

  assert.equal(result.backend, 'json')
  assert.match(result.fallbackReason ?? '', /SQLite unavailable/)
  assert.equal(existsSync(paths.databasePath), false)
  assert.equal(existsSync(`${paths.databasePath}-wal`), false)

  await result.repository.upsert(makeRecord())
  assert.equal((await result.repository.list()).length, 1)
})

test('existing SQLite failure never silently falls back to JSON', async (t) => {
  const paths = setup()
  t.after(() => rmSync(paths.directory, { recursive: true, force: true }))

  await import('node:fs/promises').then(({ mkdir }) =>
    mkdir(join(paths.directory, 'data'), { recursive: true })
  )

  writeFileSync(paths.databasePath, 'preserve-this-existing-store')

  await assert.rejects(
    createDownloadRepository({
      ...paths,
      vault: new TestVault(),
      openSqlite: () => {
        throw new Error('Existing SQLite cannot be opened')
      }
    }),
    /Existing SQLite cannot be opened/
  )

  assert.equal(
    readFileSync(paths.databasePath, 'utf8'),
    'preserve-this-existing-store'
  )
  assert.equal(existsSync(paths.jsonPath), false)
})

test('refuses to guess when both storage files exist', async (t) => {
  const paths = setup()
  t.after(() => rmSync(paths.directory, { recursive: true, force: true }))

  const { mkdir } = await import('node:fs/promises')
  await mkdir(join(paths.directory, 'data'), { recursive: true })
  await mkdir(join(paths.directory, 'fallback'), { recursive: true })

  writeFileSync(paths.databasePath, 'sqlite-placeholder')
  writeFileSync(paths.jsonPath, '{"version":1,"records":[]}')

  await assert.rejects(
    createDownloadRepository({
      ...paths,
      vault: new TestVault(),
      openSqlite: () => {
        throw new Error('Must not be called')
      }
    }),
    /SQLite database artifacts and JSON download store both exist/
  )
})

test('existing JSON store is selected without attempting SQLite', async (t) => {
  const paths = setup()
  t.after(() => rmSync(paths.directory, { recursive: true, force: true }))

  const existing = await JsonDownloadRepository.open(
    paths.jsonPath,
    new TestVault()
  )

  await existing.upsert(makeRecord())
  await existing.close()

  let sqliteAttempted = false

  const result = await createDownloadRepository({
    ...paths,
    vault: new TestVault(),
    openSqlite: () => {
      sqliteAttempted = true
      throw new Error('SQLite must not be opened')
    }
  })

  t.after(() => result.repository.close())

  assert.equal(result.backend, 'json')
  assert.equal(sqliteAttempted, false)
  assert.equal((await result.repository.list()).length, 1)
})

test('refuses orphaned SQLite sidecars without deleting them', async (t) => {
  const paths = setup()

  t.after(() => rmSync(paths.directory, { recursive: true, force: true }))

  mkdirSync(join(paths.directory, 'data'), { recursive: true })

  const walPath = `${paths.databasePath}-wal`
  writeFileSync(walPath, 'preserve-uncheckpointed-data')

  let sqliteAttempted = false

  await assert.rejects(
    createDownloadRepository({
      ...paths,
      vault: new TestVault(),
      openSqlite: () => {
        sqliteAttempted = true
        throw new Error('Must not be called')
      }
    }),
    /SQLite sidecar files exist without the primary database/
  )

  assert.equal(sqliteAttempted, false)
  assert.equal(existsSync(walPath), true)
  assert.equal(existsSync(paths.jsonPath), false)
  assert.equal(readFileSync(walPath, 'utf8'), 'preserve-uncheckpointed-data')
})