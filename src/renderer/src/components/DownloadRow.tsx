import type { ReactNode } from 'react'
import type { DownloadAction, DownloadItemView, DownloadStatus } from '@shared/downloads'
import { formatBytes, formatEta, formatSpeed, progressPercent } from '../lib/format'
import {
  AlertIcon,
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
}

/**
 * One download. It shows only real values from the store and leaves out anything unknown.
 * The thumbnail is drawn only when it is an embedded image (the page's CSP blocks remote images).
 */
export function DownloadRow({ item, onAction }: DownloadRowProps) {
  const status = STATUS_META[item.status]
  const percent = progressPercent(item.receivedBytes, item.totalBytes)
  const inProgress = item.status === 'downloading' || item.status === 'paused' || item.status === 'merging'
  const thumbnail =
    item.thumbnailUrl !== null && item.thumbnailUrl.startsWith('data:image/') ? item.thumbnailUrl : null

  const details: string[] = []
  if (item.resolution !== null) details.push(item.resolution)
  if (item.container !== null) details.push(item.container.toUpperCase())
  const size = sizeText(item)
  if (size !== null) details.push(size)

  return (
    <div className="flex items-center gap-4 rounded-xl border border-velo-border bg-velo-card p-4">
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
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>

        {details.length > 0 ? <p className="mt-1 truncate text-xs text-velo-muted">{details.join(' · ')}</p> : null}

        {inProgress ? (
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
                  <div className="h-full rounded-full bg-velo-accent transition-[width] duration-300" style={{ width: `${percent}%` }} />
                </div>
                <span className="w-10 text-right text-xs text-velo-muted tabular-nums">{Math.round(percent)}%</span>
              </div>
            ) : (
              <p className="text-xs text-velo-muted">Progress unavailable: total size unknown</p>
            )}
            {item.status === 'downloading' ? (
              <p className="mt-1.5 text-xs text-velo-muted">
                {formatSpeed(item.speedBytesPerSec)} · ETA {formatEta(item.etaSeconds)}
              </p>
            ) : null}
          </div>
        ) : null}

        {item.status === 'completed' && item.errorMessage !== null ? (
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
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {availableActions(item).map((action) => (
          <IconButton key={action} label={ACTION_META[action].label} onClick={() => onAction(action, item.id)}>
            {ACTION_META[action].icon}
          </IconButton>
        ))}
      </div>
    </div>
  )
}