import type { DownloadItemView, DownloadStatus } from '@shared/downloads'

/**
 * Private main-process download record.
 * sourceUrl must never be exposed to the renderer or persisted in plaintext.
 */
export interface DownloadRecord {
  id: string
  sourceUrl: string
  fileName: string
  filePath: string | null
  partialPath: string | null
  thumbnailUrl: string | null
  resolution: string | null
  container: string | null
  totalBytes: number | null
  receivedBytes: number
  etag: string | null
  lastModified: string | null
  acceptRanges: boolean | null
  status: DownloadStatus
  errorMessage: string | null
  createdAt: number
  updatedAt: number
  completedAt: number | null
}

/**
 * Interrupted transfers become queued after restart.
 * Their partial files and byte counts are preserved for later validation.
 */
export function normalizeInterruptedDownloads(
  records: readonly DownloadRecord[],
  now = Date.now()
): DownloadRecord[] {
  return records.map((record) => {
    if (record.status !== 'downloading' && record.status !== 'merging') {
      return { ...record }
    }

    return {
      ...record,
      status: 'queued',
      updatedAt: now,
      errorMessage: null
    }
  })
}

/**
 * Projects private records into the existing renderer-facing model.
 * Private source URLs and resume validators are deliberately excluded.
 */
export function toDownloadItemView(record: DownloadRecord): DownloadItemView {
  return {
    id: record.id,
    fileName: record.fileName,
    filePath: record.filePath,
    thumbnailUrl: record.thumbnailUrl,
    resolution: record.resolution,
    container: record.container,
    totalBytes: record.totalBytes,
    receivedBytes: record.receivedBytes,
    speedBytesPerSec: null,
    etaSeconds: null,
    status: record.status,
    errorMessage: record.errorMessage,
    canPause: record.status === 'downloading',
    canResume:
      record.status === 'queued' ||
      record.status === 'paused' ||
      record.status === 'failed',
    createdAt: record.createdAt
  }
}
