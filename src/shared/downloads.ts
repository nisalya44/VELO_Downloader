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

/** Case-insensitive search over what a person can see (name, resolution, container), newest first. */
export function filterDownloads(
  items: readonly DownloadItemView[],
  filter: DownloadFilter,
  query: string
): DownloadItemView[] {
  const needle = query.trim().toLowerCase()
  return items
    .filter((item) => matchesFilter(item.status, filter))
    .filter((item) => {
      if (needle === '') return true
      return [item.fileName, item.resolution ?? '', item.container ?? ''].some((field) =>
        field.toLowerCase().includes(needle)
      )
    })
    .sort((a, b) => b.createdAt - a.createdAt)
}

/** How many items each filter chip would show. */
export function countDownloadsByFilter(items: readonly DownloadItemView[]): Record<DownloadFilter, number> {
  const counts: Record<DownloadFilter, number> = {
    all: items.length,
    active: 0,
    queued: 0,
    paused: 0,
    completed: 0,
    failed: 0
  }
  for (const item of items) {
    if (matchesFilter(item.status, 'active')) counts.active += 1
    if (matchesFilter(item.status, 'queued')) counts.queued += 1
    if (matchesFilter(item.status, 'paused')) counts.paused += 1
    if (matchesFilter(item.status, 'completed')) counts.completed += 1
    if (matchesFilter(item.status, 'failed')) counts.failed += 1
  }
  return counts
}

/** Request to queue one direct media candidate already known to the main process. */
export interface MediaDownloadRequest {
  tabId: string
  candidateId: string
}

/** Restricted download surface exposed to the trusted VELO renderer. */
export interface DownloadsApi {
  list(): Promise<DownloadItemView[]>
  addFromMedia(input: MediaDownloadRequest): Promise<DownloadItemView>
  performAction(action: DownloadAction, id: string): Promise<void>
  onItemsChanged(listener: (items: DownloadItemView[]) => void): () => void
}
