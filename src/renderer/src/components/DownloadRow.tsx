import { useState, type ReactNode } from 'react'
import type {
  DownloadAction,
  DownloadItemView,
  DownloadKind,
  DownloadStageId,
  DownloadStageView,
  DownloadStatus
} from '@shared/downloads'
import { formatBytes, formatEta, formatSpeed, progressPercent } from '../lib/format'
import { describeWhen } from '../lib/scheduleFormat'
import { StartTimeEditor } from './StartTimeEditor'
import {
  AlertIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  ExternalIcon,
  FilmIcon,
  FolderIcon,
  PauseIcon,
  PlayIcon,
  ReloadIcon,
  TrashIcon
} from './ui/Icons'
import { Badge, IconButton } from './ui/primitives'

type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

const STATUS_META: Record<DownloadStatus, { label: string; tone: StatusTone }> = {
  queued: { label: 'Queued', tone: 'neutral' },
  downloading: { label: 'Downloading', tone: 'accent' },
  paused: { label: 'Paused', tone: 'warning' },
  merging: { label: 'Merging', tone: 'accent' },
  completed: { label: 'Completed', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' }
}

const KIND_LABELS: Record<DownloadKind, string> = {
  video: 'Video',
  audio: 'Audio',
  image: 'Image',
  captions: 'Captions'
}

const ACTION_META: Record<DownloadAction, { label: string; icon: ReactNode }> = {
  pause: { label: 'Pause', icon: <PauseIcon size={16} /> },
  resume: { label: 'Resume', icon: <PlayIcon size={16} /> },
  cancel: { label: 'Cancel', icon: <CloseIcon size={16} /> },
  retry: { label: 'Retry', icon: <ReloadIcon size={16} /> },
  remove: { label: 'Remove from list', icon: <TrashIcon size={16} /> },
  'open-file': { label: 'Open file', icon: <ExternalIcon size={16} /> },
  'open-folder': { label: 'Show in folder', icon: <FolderIcon size={16} /> }
}

/** Only the controls that are valid for this job right now (capability-aware). */
function availableActions(item: DownloadItemView): DownloadAction[] {
  const actions: DownloadAction[] = []
  switch (item.status) {
    case 'downloading':
      if (item.canPause) actions.push('pause')
      actions.push('cancel')
      break
    case 'paused':
      if (item.canResume) actions.push('resume')
      actions.push('cancel')
      break
    case 'queued':
    case 'merging':
      actions.push('cancel')
      break
    case 'failed':
    case 'cancelled':
      actions.push('retry', 'remove')
      break
    case 'completed':
      if (item.filePath !== null) actions.push('open-file', 'open-folder')
      actions.push('remove')
      break
  }
  return actions
}

interface StageStyle {
  /** Chip colours for a step that is running or finished. Full class names so Tailwind can see them. */
  chip: string
  dot: string
  bar: string
}

/** Each step has its own colour: video green, captions yellow, thumbnail violet. */
const STAGE_STYLES: Record<DownloadStageId, StageStyle> = {
  video: {
    chip: 'border-velo-success/40 bg-velo-success/10 text-velo-success',
    dot: 'bg-velo-success',
    bar: 'bg-velo-success'
  },
  captions: {
    chip: 'border-velo-captions/40 bg-velo-captions/10 text-velo-captions',
    dot: 'bg-velo-captions',
    bar: 'bg-velo-captions'
  },
  thumbnail: {
    chip: 'border-velo-thumbnail/40 bg-velo-thumbnail/10 text-velo-thumbnail',
    dot: 'bg-velo-thumbnail',
    bar: 'bg-velo-thumbnail'
  }
}
const STAGE_PENDING = 'border-velo-border bg-velo-card text-velo-muted'
const STAGE_WARNING = 'border-velo-caution/40 bg-velo-caution/10 text-velo-caution'

const STAGE_LABELS: Record<DownloadStageId, Record<'pending' | 'active' | 'done' | 'warning', string>> = {
  video: { pending: 'Video waiting', active: 'Downloading video', done: 'Video completed', warning: 'Video stopped' },
  captions: {
    pending: 'Captions waiting',
    active: 'Adding captions',
    done: 'Captions completed',
    warning: 'Captions incomplete'
  },
  thumbnail: {
    pending: 'Thumbnail waiting',
    active: 'Merging thumbnail',
    done: 'Thumbnail merge completed',
    warning: 'Thumbnail not added'
  }
}

function stageLabel(stage: DownloadStageView, status: DownloadStatus): string {
  // While yt-dlp joins the separate audio and video streams, the video step says so.
  if (stage.id === 'video' && stage.state === 'active' && status === 'merging') return 'Merging video'
  return STAGE_LABELS[stage.id][stage.state]
}

function StageChip({ stage, status }: { stage: DownloadStageView; status: DownloadStatus }) {
  const tone =
    stage.state === 'pending' ? STAGE_PENDING : stage.state === 'warning' ? STAGE_WARNING : STAGE_STYLES[stage.id].chip
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium tracking-wider whitespace-nowrap uppercase ${tone}`}
    >
      {stage.state === 'done' ? <CheckIcon size={11} /> : null}
      {stage.state === 'warning' ? <AlertIcon size={11} /> : null}
      {stage.state === 'active' ? (
        <span className={`h-1.5 w-1.5 animate-pulse rounded-full ${STAGE_STYLES[stage.id].dot}`} />
      ) : null}
      {stageLabel(stage, status)}
    </span>
  )
}

function sizeText(item: DownloadItemView): string | null {
  if (item.totalBytes !== null) {
    if (item.status === 'completed') return formatBytes(item.totalBytes)
    return `${formatBytes(item.receivedBytes)} of ${formatBytes(item.totalBytes)}`
  }
  if (item.receivedBytes > 0) return `${formatBytes(item.receivedBytes)} (total size unknown)`
  return null
}

interface DownloadRowProps {
  item: DownloadItemView
  onAction: (action: DownloadAction, id: string) => void
  /** When this download is set to start by itself (epoch ms). */
  startAt?: number | null
  /** The daily schedule paused this download; it continues when the window opens. */
  pausedBySchedule?: boolean
  /** The daily schedule window is closed, so a queued download is waiting for it to open. */
  waitingForWindow?: boolean
  /** Give this download a start time, or remove it (null). Omit to hide the schedule button. */
  onSchedule?: (id: string, startAt: number | null) => Promise<void>
}

/** Downloads that can be given a start time: waiting, running or paused ones (not one being finished). */
function canSchedule(item: DownloadItemView): boolean {
  return item.status === 'queued' || item.status === 'downloading' || item.status === 'paused'
}

/** The status badge, which also says when a held download will start. */
function statusBadge(
  item: DownloadItemView,
  extra: { startAt: number | null; pausedBySchedule: boolean; waitingForWindow: boolean }
): { label: string; tone: StatusTone } {
  if (item.status === 'paused' && extra.startAt !== null) {
    return { label: `Starts ${describeWhen(extra.startAt, Date.now())}`, tone: 'accent' }
  }
  if (item.status === 'paused' && extra.pausedBySchedule) return { label: 'Paused by schedule', tone: 'warning' }
  if (item.status === 'queued' && extra.waitingForWindow) return { label: 'Waiting for schedule', tone: 'warning' }
  return STATUS_META[item.status]
}

/**
 * One download. It shows only real values from the store and leaves out anything unknown.
 * The thumbnail is drawn only when it is an embedded image (the page's CSP blocks remote images).
 */
export function DownloadRow({
  item,
  onAction,
  startAt = null,
  pausedBySchedule = false,
  waitingForWindow = false,
  onSchedule
}: DownloadRowProps) {
  const [editing, setEditing] = useState(false)
  const status = statusBadge(item, { startAt, pausedBySchedule, waitingForWindow })
  const percent = progressPercent(item.receivedBytes, item.totalBytes)
  const inProgress = item.status === 'downloading' || item.status === 'paused' || item.status === 'merging'
  const thumbnail =
    item.thumbnailUrl !== null && item.thumbnailUrl.startsWith('data:image/') ? item.thumbnailUrl : null

  // A download with captions or a thumbnail shows each step on its own. Others look as they always did.
  const stages = item.stages
  const hasStages = stages.length > 0
  const running = item.status === 'downloading' || item.status === 'merging'
  const videoStage = stages.find((stage) => stage.id === 'video')
  // The progress bar belongs to the video step only; later steps have no byte progress.
  const waitingForStart = item.status === 'paused' && startAt !== null && item.receivedBytes === 0
  const showBar =
    inProgress && !waitingForStart && (!hasStages || item.status === 'paused' || (running && videoStage?.state === 'active'))
  const showMetrics = item.status === 'downloading' && (!hasStages || videoStage?.state === 'active')
  // While steps are running their chips say what is happening, so the single status badge steps aside.
  const showStatusBadge = !hasStages || !(running || item.status === 'completed')
  const stageNotes = stages.filter((stage) => stage.state === 'warning' && stage.message !== null)

  const details: string[] = []
  if (item.resolution !== null) details.push(item.resolution)
  if (item.container !== null) details.push(item.container.toUpperCase())
  const size = sizeText(item)
  if (size !== null && !(hasStages && !showBar && item.status !== 'completed' && videoStage?.state !== 'active')) {
    details.push(size)
  }

  return (
    <div className="rounded-xl border border-velo-border bg-velo-card p-4">
      <div className="flex items-center gap-4">
        <div className="flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-velo-border bg-velo-surface text-velo-muted">
          {thumbnail !== null ? (
            <img src={thumbnail} alt="" className="h-full w-full object-cover" />
          ) : (
            <FilmIcon size={22} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <p className="min-w-0 truncate text-sm font-medium text-velo-text" title={item.fileName}>
              {item.fileName}
            </p>
            <Badge tone="accent">{KIND_LABELS[item.kind]}</Badge>
            {showStatusBadge ? <Badge tone={status.tone}>{status.label}</Badge> : null}
          </div>

          {details.length > 0 ? <p className="mt-1 truncate text-xs text-velo-muted">{details.join(' · ')}</p> : null}

          {hasStages && (running || item.status === 'completed') ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Download steps">
              {stages.map((stage) => (
                <StageChip key={stage.id} stage={stage} status={item.status} />
              ))}
            </div>
          ) : null}

          {showBar ? (
            <div className="mt-2.5">
              {percent !== null ? (
                <div className="flex items-center gap-3">
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(percent)}
                    className="h-1.5 flex-1 overflow-hidden rounded-full bg-velo-surface"
                  >
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${hasStages ? STAGE_STYLES.video.bar : 'bg-velo-accent'}`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <span className="w-10 text-right text-xs text-velo-muted tabular-nums">{Math.round(percent)}%</span>
                </div>
              ) : (
                <p className="text-xs text-velo-muted">Progress unavailable: total size unknown</p>
              )}
              {showMetrics ? (
                <p className="mt-1.5 text-xs text-velo-muted">
                  {formatSpeed(item.speedBytesPerSec)} · ETA {formatEta(item.etaSeconds)}
                </p>
              ) : null}
            </div>
          ) : null}

          {item.status === 'completed' && stageNotes.length > 0
            ? stageNotes.map((stage) => (
                <p key={stage.id} className="mt-2 flex items-start gap-1.5 text-xs text-velo-caution">
                  <AlertIcon size={14} className="mt-px shrink-0" />
                  <span className="min-w-0 break-words select-text">{stage.message}</span>
                </p>
              ))
            : null}

          {item.status === 'completed' && item.errorMessage !== null && stageNotes.length === 0 ? (
            <p className="mt-2 flex items-start gap-1.5 text-xs text-velo-warning">
              <AlertIcon size={14} className="mt-px shrink-0" />
              <span className="min-w-0 break-words select-text">{item.errorMessage}</span>
            </p>
          ) : null}

          {item.status === 'failed' && item.errorMessage !== null ? (
            <p className="mt-2 flex items-start gap-1.5 text-xs text-velo-danger">
              <AlertIcon size={14} className="mt-px shrink-0" />
              <span className="min-w-0 break-words select-text">{item.errorMessage}</span>
            </p>
          ) : null}

          <dl className="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 border-t border-velo-border pt-2 text-xs">
            <dt className="text-velo-muted">File</dt>
            <dd className="break-all text-velo-text select-text">{item.fileName}</dd>
            <dt className="text-velo-muted">Folder</dt>
            <dd className="break-all text-velo-text select-text">{item.folderName ?? 'Set when the download starts'}</dd>
            <dt className="text-velo-muted">Location</dt>
            <dd className="break-all text-velo-text select-text">{item.location ?? 'Set when the download starts'}</dd>
          </dl>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onSchedule !== undefined && canSchedule(item) ? (
            <IconButton
              label={startAt !== null ? 'Change start time' : 'Start at a set time'}
              active={editing || startAt !== null}
              onClick={() => setEditing((open) => !open)}
            >
              <ClockIcon size={16} />
            </IconButton>
          ) : null}
          {availableActions(item).map((action) => (
            <IconButton
              key={action}
              label={action === 'resume' && startAt !== null ? 'Start now' : ACTION_META[action].label}
              onClick={() => onAction(action, item.id)}
            >
              {ACTION_META[action].icon}
            </IconButton>
          ))}
        </div>
      </div>

      {editing && onSchedule !== undefined && canSchedule(item) ? (
        <StartTimeEditor
          current={startAt}
          onSave={async (time) => {
            await onSchedule(item.id, time)
            setEditing(false)
          }}
          onRemove={async () => {
            await onSchedule(item.id, null)
            setEditing(false)
          }}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  )
}
