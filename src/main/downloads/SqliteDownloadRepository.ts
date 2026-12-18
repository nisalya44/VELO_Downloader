import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { DownloadStatus } from '@shared/downloads'
import { parseStages } from '../../shared/downloads.ts'
import type { DownloadRecord } from './DownloadTypes'
import type { DownloadRepository, DownloadSecretVault } from './DownloadRepository'
import { migrateDownloadDatabase } from './DownloadMigrations.ts'

interface DownloadRow {
  id: string
  source_url_encrypted: string
  file_name: string
  file_path: string | null
  partial_path: string | null
  thumbnail_url: string | null
  resolution: string | null
  container: string | null
  total_bytes: number | null
  received_bytes: number
  etag: string | null
  last_modified: string | null
  accept_ranges: number | null
  status: DownloadStatus
  error_message: string | null
  stages_json: string | null
  folder_name: string | null
  created_at: number
  updated_at: number
  completed_at: number | null
}

const COLUMNS = `
  id, source_url_encrypted, file_name, file_path, partial_path,
  thumbnail_url, resolution, container, total_bytes, received_bytes,
  etag, last_modified, accept_ranges, status, error_message, stages_json,
  created_at, updated_at, completed_at, folder_name
`

function assertRecord(record: DownloadRecord): void {
  if (!record.id || record.id.length > 128) {
    throw new Error('Invalid download ID')
  }

  if (!record.sourceUrl || record.sourceUrl.length > 65536) {
    throw new Error('Invalid download source URL')
  }

  if (!record.fileName || record.fileName.length > 1024) {
    throw new Error('Invalid download filename')
  }

  if (
    !Number.isSafeInteger(record.receivedBytes) ||
    record.receivedBytes < 0
  ) {
    throw new Error('Invalid received byte count')
  }

  if (
    record.totalBytes !== null &&
    (!Number.isSafeInteger(record.totalBytes) || record.totalBytes < 0)
  ) {
    throw new Error('Invalid total byte count')
  }

  for (const timestamp of [record.createdAt, record.updatedAt]) {
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new Error('Invalid download timestamp')
    }
  }

  if (
    record.completedAt !== null &&
    (!Number.isSafeInteger(record.completedAt) || record.completedAt < 0)
  ) {
    throw new Error('Invalid completion timestamp')
  }
}

function toRecord(row: DownloadRow, sourceUrl: string): DownloadRecord {
  const stages = row.stages_json === null ? [] : parseStages(row.stages_json)
  return {
    id: row.id,
    sourceUrl,
    fileName: row.file_name,
    filePath: row.file_path,
    partialPath: row.partial_path,
    thumbnailUrl: row.thumbnail_url,
    resolution: row.resolution,
    container: row.container,
    totalBytes: row.total_bytes,
    receivedBytes: row.received_bytes,
    etag: row.etag,
    lastModified: row.last_modified,
    acceptRanges:
      row.accept_ranges === null ? null : row.accept_ranges === 1,
    status: row.status,
    errorMessage: row.error_message,
    ...(stages.length > 0 ? { stages } : {}),
    ...(row.folder_name === null ? {} : { folder: row.folder_name }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at
  }
}

export class SqliteDownloadRepository implements DownloadRepository {
  private closed = false
  private closing = false
  private tail: Promise<void> = Promise.resolve()
  private closePromise: Promise<void> | null = null

  private readonly database: DatabaseSync
  private readonly vault: DownloadSecretVault
  /** Encrypting the URL is a slow OS call; progress saves reuse the last result. */
  private readonly encryptedUrls = new Map<string, { url: string; encrypted: string }>()

  constructor(database: DatabaseSync, vault: DownloadSecretVault) {
    this.database = database
    this.vault = vault
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA secure_delete = ON;
    `)

    migrateDownloadDatabase(this.database)
  }

  static open(
    databasePath: string,
    vault: DownloadSecretVault
  ): SqliteDownloadRepository {
    mkdirSync(dirname(databasePath), { recursive: true })

    const database = new DatabaseSync(databasePath)

    try {
      return new SqliteDownloadRepository(database, vault)
    } catch (error) {
      database.close()
      throw error
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closed || this.closing) {
      return Promise.reject(new Error('Download repository is closed'))
    }

    const result = this.tail.then(async () => {
      if (this.closed) {
        throw new Error('Download repository is closed')
      }

      return operation()
    })

    this.tail = result.then(
      () => undefined,
      () => undefined
    )

    return result
  }

  private async decodeRow(row: DownloadRow): Promise<DownloadRecord> {
    const sourceUrl = await this.vault.decrypt(row.source_url_encrypted)
    return toRecord(row, sourceUrl)
  }

  async list(): Promise<DownloadRecord[]> {
    return this.enqueue(async () => {
      const rows = this.database
        .prepare(`SELECT ${COLUMNS} FROM downloads ORDER BY created_at DESC`)
        .all() as unknown as DownloadRow[]

      const records: DownloadRecord[] = []

      for (const row of rows) {
        records.push(await this.decodeRow(row))
      }

      return records
    })
  }

  async get(id: string): Promise<DownloadRecord | null> {
    return this.enqueue(async () => {
      const row = this.database
        .prepare(`SELECT ${COLUMNS} FROM downloads WHERE id = ?`)
        .get(id) as unknown as DownloadRow | undefined

      if (!row) return null

      return this.decodeRow(row)
    })
  }

  async upsert(record: DownloadRecord): Promise<void> {
    assertRecord(record)

    return this.enqueue(async () => {
      const cached = this.encryptedUrls.get(record.id)
      let encryptedUrl: string
      if (cached && cached.url === record.sourceUrl) {
        encryptedUrl = cached.encrypted
      } else {
        encryptedUrl = await this.vault.encrypt(record.sourceUrl)
        this.encryptedUrls.set(record.id, { url: record.sourceUrl, encrypted: encryptedUrl })
      }

      this.database.prepare(`
        INSERT INTO downloads (${COLUMNS})
        VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
        ON CONFLICT(id) DO UPDATE SET
          source_url_encrypted = excluded.source_url_encrypted,
          file_name = excluded.file_name,
          file_path = excluded.file_path,
          partial_path = excluded.partial_path,
          thumbnail_url = excluded.thumbnail_url,
          resolution = excluded.resolution,
          container = excluded.container,
          total_bytes = excluded.total_bytes,
          received_bytes = excluded.received_bytes,
          etag = excluded.etag,
          last_modified = excluded.last_modified,
          accept_ranges = excluded.accept_ranges,
          status = excluded.status,
          error_message = excluded.error_message,
          stages_json = excluded.stages_json,
          updated_at = excluded.updated_at,
          completed_at = excluded.completed_at,
          folder_name = excluded.folder_name
      `).run(
        record.id,
        encryptedUrl,
        record.fileName,
        record.filePath,
        record.partialPath,
        record.thumbnailUrl,
        record.resolution,
        record.container,
        record.totalBytes,
        record.receivedBytes,
        record.etag,
        record.lastModified,
        record.acceptRanges === null ? null : Number(record.acceptRanges),
        record.status,
        record.errorMessage,
        record.stages !== undefined && record.stages.length > 0 ? JSON.stringify(record.stages) : null,
        record.createdAt,
        record.updatedAt,
        record.completedAt,
        record.folder ?? null
      )
    })
  }

  async remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      this.database
        .prepare('DELETE FROM downloads WHERE id = ?')
        .run(id)
      this.encryptedUrls.delete(id)
    })
  }

  close(): Promise<void> {
    if (this.closed) return Promise.resolve()
    if (this.closePromise !== null) return this.closePromise

    this.closing = true

    const closing = this.tail.then(() => {
      // Do not close the connection if checkpointing fails.
      // The database must remain available for a genuine retry.
      this.database.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      this.database.close()
      this.closed = true
    })

    this.closePromise = closing

    this.tail = closing.then(
      () => undefined,
      () => undefined
    )

    // A failed attempt releases the closing state so a later attempt
    // can retry the checkpoint and database close.
    void closing.catch(() => {
      if (this.closePromise === closing) {
        this.closePromise = null
        this.closing = false
      }
    })

    return closing
  }
}
