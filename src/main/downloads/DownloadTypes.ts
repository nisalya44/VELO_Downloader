import { basename, dirname } from 'node:path'
import type { DownloadItemView, DownloadStageView, DownloadStatus } from '@shared/downloads'
import { downloadKind } from '../../shared/downloads.ts'

/**
 * Private main-process download record.
 * sourceUrl must never be exposed to the renderer or persisted in plaintext.
 */
export interface DownloadRecord {
  id: string
  sourceUrl: string
  fileName: string
  /** Name of the group folder this download is saved in. Absent for a lone file. */
  folder?: string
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
  /** Separate steps (video, captions, thumbnail) while and after they run. Absent for a single-step download. */
  stages?: DownloadStageView[]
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

    // The steps are planned again when the download restarts, so the old ones are dropped.
    const { stages: _stale, ...rest } = record
    return {
      ...rest,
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
    kind: downloadKind(record.container, record.fileName),
    folderName: record.filePath === null ? record.folder ?? null : basename(dirname(record.filePath)),
    location: record.filePath === null ? null : dirname(record.filePath),
    thumbnailUrl: record.thumbnailUrl,
    resolution: record.resolution,
    container: record.container,
    totalBytes: record.totalBytes,
    receivedBytes: record.receivedBytes,
    speedBytesPerSec: null,
    etaSeconds: null,
    status: record.status,
    errorMessage: record.errorMessage,
    stages: (record.stages ?? []).map((stage) => ({ ...stage })),
    canPause: record.status === 'downloading',
    canResume:
      record.status === 'queued' ||
      record.status === 'paused' ||
      record.status === 'failed',
    createdAt: record.createdAt
  }
}
