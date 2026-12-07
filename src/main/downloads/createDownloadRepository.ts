import { mkdir, rm, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { DownloadRepository, DownloadSecretVault } from './DownloadRepository.ts'
import { JsonDownloadRepository } from './JsonDownloadRepository.ts'
import { SqliteDownloadRepository } from './SqliteDownloadRepository.ts'

export type DownloadStorageBackend = 'sqlite' | 'json'

export interface DownloadRepositoryHandle {
  repository: DownloadRepository
  backend: DownloadStorageBackend
  fallbackReason?: string
}

export interface CreateDownloadRepositoryOptions {
  databasePath: string
  jsonPath: string
  vault: DownloadSecretVault
  openSqlite?: (
    databasePath: string,
    vault: DownloadSecretVault
  ) => DownloadRepository
}

const SQLITE_SUFFIXES = ['', '-wal', '-shm', '-journal'] as const

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath)

    if (!info.isFile()) {
      throw new Error(`Storage path is not a regular file: ${filePath}`)
    }

    return true
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      return false
    }

    throw error
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function createDownloadRepository(
  options: CreateDownloadRepositoryOptions
): Promise<DownloadRepositoryHandle> {
  const { databasePath, jsonPath, vault } = options

  if (!databasePath || !jsonPath || databasePath === jsonPath) {
    throw new Error('Invalid download repository paths')
  }

  await mkdir(dirname(databasePath), { recursive: true })

  const [sqliteArtifacts, jsonExists] = await Promise.all([
    Promise.all(
      SQLITE_SUFFIXES.map((suffix) => fileExists(databasePath + suffix))
    ),
    fileExists(jsonPath)
  ])

  const sqliteExists = sqliteArtifacts[0] === true
  const sqliteSidecarsExist = sqliteArtifacts.slice(1).some(Boolean)
  const anySqliteArtifactExists = sqliteArtifacts.some(Boolean)

  // Never guess which store is authoritative.
  if (jsonExists && anySqliteArtifactExists) {
    throw new Error(
      'SQLite database artifacts and JSON download store both exist. Automatic selection is unsafe; preserve all files for recovery.'
    )
  }

  // An orphaned WAL or journal may contain the only copy of committed
  // or uncheckpointed data. Never initialize an empty database over it.
  if (!sqliteExists && sqliteSidecarsExist) {
    throw new Error(
      'SQLite sidecar files exist without the primary database. Preserve them for recovery; automatic initialization is unsafe.'
    )
  }

  if (jsonExists) {
    return {
      repository: await JsonDownloadRepository.open(jsonPath, vault),
      backend: 'json'
    }
  }

  const openSqlite =
    options.openSqlite ??
    ((path, secretVault) =>
      SqliteDownloadRepository.open(path, secretVault))

  // Never hide a failure from an existing database by switching stores.
  if (sqliteExists) {
    return {
      repository: openSqlite(databasePath, vault),
      backend: 'sqlite'
    }
  }

  // First launch: SQLite is preferred.
  try {
    return {
      repository: openSqlite(databasePath, vault),
      backend: 'sqlite'
    }
  } catch (sqliteError) {
    // No primary database or sidecars existed before this attempt.
    await Promise.all(
      SQLITE_SUFFIXES.map((suffix) =>
        rm(databasePath + suffix, { force: true })
      )
    )

    try {
      return {
        repository: await JsonDownloadRepository.open(jsonPath, vault),
        backend: 'json',
        fallbackReason: errorMessage(sqliteError)
      }
    } catch (jsonError) {
      throw new AggregateError(
        [sqliteError, jsonError],
        'Unable to initialize either download storage backend'
      )
    }
  }
}
