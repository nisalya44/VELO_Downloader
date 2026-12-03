/**
 * Download model shared by the UI and (from Phase 5) the download engine.
 * The UI never creates download items itself; the main process owns them.
 */
export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'merging'
  | 'completed'
  | 'failed'
  | 'cancelled'

/** 'failed' also covers cancelled items. */
export type DownloadFilter = 'all' | 'active' | 'queued' | 'paused' | 'completed' | 'failed'

export type DownloadAction =
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'retry'
  | 'remove'
  | 'open-file'
  | 'open-folder'

export interface DownloadItemView {
  id: string
  fileName: string
  /** Absolute path of the file on disk; null until known. */
  filePath: string | null
  thumbnailUrl: string | null
  /** For example "1080p". Null when unknown - never invented. */
  resolution: string | null
  container: string | null
  totalBytes: number | null
  receivedBytes: number
  speedBytesPerSec: number | null
  etaSeconds: number | null
  status: DownloadStatus
  errorMessage: string | null
  /** Which controls are valid for this job (capability matrix). */
  canPause: boolean
  canResume: boolean
  createdAt: number
}

export function matchesFilter(status: DownloadStatus, filter: DownloadFilter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'active':
      return status === 'downloading' || status === 'merging'
    case 'queued':
      return status === 'queued'
    case 'paused':
      return status === 'paused'
    case 'completed':
      return status === 'completed'
    case 'failed':
      return status === 'failed' || status === 'cancelled'
  }
}