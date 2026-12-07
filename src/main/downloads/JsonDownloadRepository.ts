import { randomUUID } from 'node:crypto'
import { open, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { DownloadStatus } from '@shared/downloads'
import type { DownloadRecord } from './DownloadTypes.ts'
import type { DownloadRepository, DownloadSecretVault } from './DownloadRepository.ts'

interface StoredDownloadRecord extends Omit<DownloadRecord, 'sourceUrl'> {
  sourceUrlEncrypted: string
}

interface JsonDownloadDocument {
  version: 1
  records: StoredDownloadRecord[]
}

const VALID_STATUSES = new Set<DownloadStatus>([
  'queued',
  'downloading',
  'paused',
  'merging',
  'completed',
  'failed',
  'cancelled'
])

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

  if (!VALID_STATUSES.has(record.status)) {
    throw new Error('Invalid download status')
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

  if (
    !Number.isSafeInteger(record.createdAt) ||
    record.createdAt < 0 ||
    !Number.isSafeInteger(record.updatedAt) ||
    record.updatedAt < 0
  ) {
    throw new Error('Invalid download timestamp')
  }

  if (
    record.completedAt !== null &&
    (!Number.isSafeInteger(record.completedAt) || record.completedAt < 0)
  ) {
    throw new Error('Invalid completion timestamp')
  }

  if (record.acceptRanges !== null && typeof record.acceptRanges !== 'boolean') {
    throw new Error('Invalid range support value')
  }
}

function cloneRecord(record: DownloadRecord): DownloadRecord {
  return { ...record }
}

export class JsonDownloadRepository implements DownloadRepository {
  private readonly records = new Map<string, DownloadRecord>()
  private tail: Promise<void> = Promise.resolve()
  private closed = false
  private closePromise: Promise<void> | null = null

  private readonly filePath: string
  private readonly vault: DownloadSecretVault

  private constructor(filePath: string, vault: DownloadSecretVault) {
    this.filePath = filePath
    this.vault = vault
  }

  static async open(
    filePath: string,
    vault: DownloadSecretVault
  ): Promise<JsonDownloadRepository> {
    await mkdir(dirname(filePath), { recursive: true })

    const repository = new JsonDownloadRepository(filePath, vault)

    await repository.load()

    return repository
  }

  private async load(): Promise<void> {
    let contents: string

    try {
      contents = await readFile(this.filePath, 'utf8')
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return
      }

      throw error
    }

    let document: unknown

    try {
      document = JSON.parse(contents)
    } catch {
      throw new Error('Download JSON database is corrupted')
    }

    if (
      typeof document !== 'object' ||
      document === null ||
      !('version' in document) ||
      document.version !== 1 ||
      !('records' in document) ||
      !Array.isArray(document.records) ||
      document.records.length > 10000
    ) {
      throw new Error('Unsupported or invalid download JSON database')
    }

    for (const value of document.records) {
      if (
        typeof value !== 'object' ||
        value === null ||
        !('sourceUrlEncrypted' in value) ||
        typeof value.sourceUrlEncrypted !== 'string' ||
        value.sourceUrlEncrypted.length === 0 ||
        'sourceUrl' in value ||
        !('id' in value) ||
        typeof value.id !== 'string'
      ) {
        throw new Error('Invalid stored download record')
      }

      if (this.records.has(value.id)) {
        throw new Error('Duplicate download ID in JSON database')
      }

      const stored = value as unknown as StoredDownloadRecord
      const { sourceUrlEncrypted, ...fields } = stored

      const record: DownloadRecord = {
        ...fields,
        sourceUrl: await this.vault.decrypt(sourceUrlEncrypted)
      }

      assertRecord(record)
      this.records.set(record.id, record)
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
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

  private async persist(records: Map<string, DownloadRecord>): Promise<void> {
    const storedRecords: StoredDownloadRecord[] = []

    for (const record of records.values()) {
      const { sourceUrl, ...fields } = record

      storedRecords.push({
        ...fields,
        sourceUrlEncrypted: await this.vault.encrypt(sourceUrl)
      })
    }

    const document: JsonDownloadDocument = {
      version: 1,
      records: storedRecords
    }

    const temporaryPath =
      `${this.filePath}.${process.pid}.${randomUUID()}.tmp`

    let handle: Awaited<ReturnType<typeof open>> | null = null

    try {
      handle = await open(temporaryPath, 'wx', 0o600)

      await handle.writeFile(JSON.stringify(document, null, 2), 'utf8')
      await handle.sync()
      await handle.close()
      handle = null

      // Replace only after the new file has been written and flushed.
      await rename(temporaryPath, this.filePath)
    } catch (error) {
      if (handle !== null) {
        await handle.close().catch(() => undefined)
      }

      await rm(temporaryPath, { force: true }).catch(() => undefined)
      throw error
    }
  }

  list(): Promise<DownloadRecord[]> {
    return this.enqueue(async () =>
      [...this.records.values()]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(cloneRecord)
    )
  }

  get(id: string): Promise<DownloadRecord | null> {
    return this.enqueue(async () => {
      const record = this.records.get(id)
      return record ? cloneRecord(record) : null
    })
  }

  async upsert(record: DownloadRecord): Promise<void> {
    assertRecord(record)

    return this.enqueue(async () => {
      const existing = this.records.get(record.id)

      const nextRecord = cloneRecord({
        ...record,
        createdAt: existing?.createdAt ?? record.createdAt
      })

      const next = new Map(this.records)
      next.set(record.id, nextRecord)

      await this.persist(next)

      // Update memory only after durable persistence succeeds.
      this.records.clear()

      for (const [id, value] of next) {
        this.records.set(id, value)
      }
    })
  }

  async remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      if (!this.records.has(id)) return

      const next = new Map(this.records)
      next.delete(id)

      await this.persist(next)

      this.records.clear()

      for (const [recordId, record] of next) {
        this.records.set(recordId, record)
      }
    })
  }

  close(): Promise<void> {
    if (this.closePromise !== null) return this.closePromise

    const closing = this.tail.then(() => {
      this.closed = true
    })

    this.closePromise = closing
    this.tail = closing.then(
      () => undefined,
      () => undefined
    )

    return closing
  }
}
