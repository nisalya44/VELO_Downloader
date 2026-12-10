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
