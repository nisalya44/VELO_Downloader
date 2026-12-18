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

/**
 * A download can have several separate steps. Each one is shown on its own in the card, so a finished
 * video is not mixed up with captions or the thumbnail that are still being added afterwards.
 */
export type DownloadStageId = 'video' | 'captions' | 'thumbnail'

/** 'warning' means the step ended with a problem or was stopped; the file itself is still saved. */
export type DownloadStageState = 'pending' | 'active' | 'done' | 'warning'

export interface DownloadStageView {
  id: DownloadStageId
  state: DownloadStageState
  /** A short note for a 'warning' step. Null otherwise. */
  message: string | null
}

const STAGE_IDS: readonly DownloadStageId[] = ['video', 'captions', 'thumbnail']
const STAGE_STATES: readonly DownloadStageState[] = ['pending', 'active', 'done', 'warning']

/** Reads stored stages back safely. Anything unknown or malformed is dropped, never trusted. */
export function parseStages(value: unknown): DownloadStageView[] {
  let list: unknown = value
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []
  const stages: DownloadStageView[] = []
  for (const entry of list.slice(0, STAGE_IDS.length)) {
    if (typeof entry !== 'object' || entry === null) continue
    const { id, state, message } = entry as Record<string, unknown>
    if (!STAGE_IDS.includes(id as DownloadStageId) || !STAGE_STATES.includes(state as DownloadStageState)) continue
    if (stages.some((stage) => stage.id === id)) continue
    stages.push({
      id: id as DownloadStageId,
      state: state as DownloadStageState,
      message: typeof message === 'string' && message.trim() !== '' ? message.slice(0, 400) : null
    })
  }
  return stages
}

export type DownloadKind = 'video' | 'audio' | 'image' | 'captions'

const AUDIO_TYPES = new Set(['mp3', 'm4a', 'aac', 'wav', 'oga', 'ogg', 'opus', 'flac'])
const IMAGE_TYPES = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'ico', 'avif', 'svg'])

/** What a file is, judged by its type. Anything that is not audio, a picture or captions is a video. */
export function downloadKind(container: string | null, fileName: string): DownloadKind {
  const type = (container ?? fileName.slice(fileName.lastIndexOf('.') + 1)).toLowerCase()
  if (type === 'srt' || type === 'vtt') return 'captions'
  if (AUDIO_TYPES.has(type)) return 'audio'
  return IMAGE_TYPES.has(type) ? 'image' : 'video'
}

export interface DownloadItemView {
  id: string
  fileName: string
  /** Absolute path of the file on disk; null until known. */
  filePath: string | null
  kind: DownloadKind
  /** Name of the folder the file is in; null until known. */
  folderName: string | null
  /** Full path of that folder; null until the download has started. */
  location: string | null
  /** Main sends THUMBNAIL_UNCHANGED instead of a repeated image; the UI store restores the last one. */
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
  /**
   * The separate steps of this download (video, captions, thumbnail), in order. Empty when the
   * download is just one step, so the card looks the same as before.
   */
  stages: DownloadStageView[]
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

/** Case-insensitive search over what a person can see (name, resolution, container). An empty query matches all. */
export function matchesQuery(item: DownloadItemView, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  return [item.fileName, item.resolution ?? '', item.container ?? ''].some((field) =>
    field.toLowerCase().includes(needle)
  )
}

/** Case-insensitive search over what a person can see (name, resolution, container), newest first. */
export function filterDownloads(
  items: readonly DownloadItemView[],
  filter: DownloadFilter,
  query: string
): DownloadItemView[] {
  return items
    .filter((item) => matchesFilter(item.status, filter))
    .filter((item) => matchesQuery(item, query))
    .sort((a, b) => b.createdAt - a.createdAt)
}

/** How many items each filter chip would show. With a search text, only matching items are counted. */
export function countDownloadsByFilter(
  allItems: readonly DownloadItemView[],
  query = ''
): Record<DownloadFilter, number> {
  const items = query.trim() === '' ? allItems : allItems.filter((item) => matchesQuery(item, query))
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

/** Actions that apply to many downloads at once. */
export type BulkDownloadAction = 'pause-all' | 'resume-all' | 'retry-all' | 'delete-unfinished' | 'delete-all'

export const BULK_DOWNLOAD_ACTIONS: readonly BulkDownloadAction[] = ['pause-all', 'resume-all', 'retry-all', 'delete-unfinished', 'delete-all']

export interface BulkDownloadResult {
  /** Downloads the action was applied to. */
  affected: number
  /** Downloads it could not be applied to (the rest were still done). */
  failed: number
}

/**
 * Which downloads each bulk action applies to.
 * pause-all: waiting and running downloads. resume-all: paused ones, continuing where they stopped.
 * retry-all: failed or cancelled ones, started again. delete-unfinished: everything that is not finished yet
 * (running, waiting, paused, failed, cancelled); completed downloads are never touched.
 * delete-all: every download in the list, completed ones included.
 */
export function bulkActionApplies(action: BulkDownloadAction, status: DownloadStatus): boolean {
  switch (action) {
    case 'pause-all':
      return status === 'queued' || status === 'downloading'
    case 'resume-all':
      return status === 'paused'
    case 'retry-all':
      return status === 'failed' || status === 'cancelled'
    case 'delete-unfinished':
      return status !== 'completed'
    case 'delete-all':
      return true
  }
}

/** How many downloads each bulk action would affect right now. */
export function countBulkTargets(items: readonly { status: DownloadStatus }[]): Record<BulkDownloadAction, number> {
  const counts: Record<BulkDownloadAction, number> = {
    'pause-all': 0,
    'resume-all': 0,
    'retry-all': 0,
    'delete-unfinished': 0,
    'delete-all': 0
  }
  for (const item of items) {
    for (const action of BULK_DOWNLOAD_ACTIONS) {
      if (bulkActionApplies(action, item.status)) counts[action] += 1
    }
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
  performBulkAction(action: BulkDownloadAction): Promise<BulkDownloadResult>
  onItemsChanged(listener: (items: DownloadItemView[]) => void): () => void
}

/** Placeholder for a thumbnail the UI already has, so big embedded images are not re-sent every update. */
export const THUMBNAIL_UNCHANGED = '@unchanged'
