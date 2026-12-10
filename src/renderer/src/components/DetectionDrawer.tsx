import { useEffect, useState } from 'react'
import { formatBytes } from '../lib/format'
import { announcePageAds, splitAds } from '../lib/ads'
import {
  formatMediaDuration,
  formatMediaResolution
} from '../lib/mediaPresentation'
import { useMediaStore } from '../stores/mediaStore'
import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'
import { AdSection } from './AdSection'
import { AudioDetectionPanel } from './AudioDetectionPanel'
import { ExtractorPanel } from './ExtractorPanel'
import { ImageDetectionPanel } from './ImageDetectionPanel'
import { CloseIcon, FilmIcon, PopOutIcon, ShieldIcon } from './ui/Icons'
import { Badge, IconButton } from './ui/primitives'
import type { DetectionMode } from '@shared/detection'
import type {
  MediaCandidateSummary,
  MediaDetectionSource,
  MediaProtection
} from '@shared/media'

const SOURCE_LABELS: Record<MediaDetectionSource, string> = {
  html5: 'HTML5 media',
  network: 'Network request',
  hls: 'HLS manifest',
  dash: 'MPEG-DASH manifest',
  'site-extractor': 'Site extractor'
}

const SOURCES = [
  {
    name: 'HTML5 page media',
    detail: 'Video and audio elements in the current document',
    active: true
  },
  {
    name: 'Network requests',
    detail: 'Direct media files observed during page loading',
    active: true
  },
  {
    name: 'Streaming manifests',
    detail: 'HLS and MPEG-DASH playlist inspection',
    active: true
  },
  {
    name: 'Embedded player activity',
    detail: 'Aggregated embedded streaming requests; not a download source',
    active: true
  },
  {
    name: 'Site extraction',
    detail: 'YouTube and other supported websites through the extraction engine',
    active: true
  }
] as const

function protectionLabel(protection: MediaProtection): string {
  return protection === 'drm-protected'
    ? 'DRM protected'
    : 'Not verified'
}

function protectionTone(
  protection: MediaProtection
): 'danger' | 'warning' {
  return protection === 'drm-protected'
    ? 'danger'
    : 'warning'
}

function EmptyMediaState({
  title,
  body
}: {
  title: string
  body: string
}) {
  return (
    <div className="rounded-xl border border-velo-border bg-velo-card px-5 py-8 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-velo-border bg-velo-surface text-velo-muted">
        <FilmIcon size={22} />
      </div>

      <h3 className="mt-4 text-sm font-semibold text-velo-text">
        {title}
      </h3>

      <p className="mt-2 text-xs leading-relaxed text-velo-muted">
        {body}
      </p>
    </div>
  )
}

const MODE_TITLES: Record<DetectionMode, string> = {
  video: 'Media detection',
  audio: 'Audio detection',
  image: 'Image detection'
}

export interface DetectionViewProps {
  /** Which list to show. */
  mode: DetectionMode
  /** Whether the list is on screen (scans only run while it is). */
  open: boolean
  /** Adds a close button to the header. */
  onClose?: () => void
  /** Adds a button to the header that opens this list in its own window. */
  onPopOut?: () => void
  /** Fill the available width instead of the drawer's fixed column. */
  fluid?: boolean
}

/**
 * The detection list itself: header, scan controls, results and footer note. It is shown inside the
 * drawer next to the page, and also on its own in the separate detection window.
 */
export function DetectionView({ mode, open, onClose, onPopOut, fluid = false }: DetectionViewProps) {
  const showNotice = useUiStore((state) => state.showNotice)
  const [pendingDownloadId, setPendingDownloadId] = useState<string | null>(null)
  const audioMode = mode === 'audio'
  const [audioCount, setAudioCount] = useState(0)
  const imageMode = mode === 'image'
  const [imageCount, setImageCount] = useState(0)

  const activeTab = useTabsStore((state) =>
    state.tabs.find((tab) => tab.id === state.activeTabId) ?? null
  )

  const browserStatus = useTabsStore((state) => state.status)

  const snapshot = useMediaStore((state) =>
    activeTab
      ? state.snapshotsByTabId[activeTab.id]
      : undefined
  )

  const candidates = snapshot?.candidates ?? []
  const streamingActivities = snapshot?.streamingActivities ?? []
  const { content, ads } = splitAds(candidates)
  const detectionCount = content.length + streamingActivities.length

  // Tell the person as soon as an ad shows up, even while the drawer is closed.
  const adPage = snapshot ? `${snapshot.tabId}:${snapshot.generation}` : null
  useEffect(() => {
    if (adPage !== null) announcePageAds(adPage, ads.length)
  }, [adPage, ads.length])

  const handleDownloadCandidate = async (candidateId: string): Promise<void> => {
    if (!activeTab || pendingDownloadId !== null) return
    setPendingDownloadId(candidateId)
    try {
      const item = await window.velo.downloads.addFromMedia({
        tabId: activeTab.id,
        candidateId
      })
      showNotice(`Added ${item.fileName} to the download queue.`)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'This media file could not be queued.')
    } finally {
      setPendingDownloadId(null)
    }
  }

  const card = (candidate: MediaCandidateSummary) => {
    const isVideo = candidate.kind === 'video'
    const isProtected = candidate.protection === 'drm-protected'
    const canDownload =
      !isProtected &&
      (candidate.source === 'network' ||
        (candidate.source === 'html5' &&
          (candidate.mimeType?.startsWith('video/') ||
            candidate.mimeType?.startsWith('audio/'))))

    const title =
      candidate.title ??
      (isVideo ? 'Video' : candidate.kind === 'audio' ? 'Audio' : 'Media')

    const resolution = formatMediaResolution(
      candidate.kind,
      candidate.width,
      candidate.height
    )

    const details = [
      candidate.mimeType ?? candidate.container?.toUpperCase() ?? null,
      resolution,
      candidate.durationSeconds !== null
        ? formatMediaDuration(candidate.durationSeconds)
        : null,
      candidate.sizeBytes !== null ? formatBytes(candidate.sizeBytes) : null
    ].filter((part): part is string => part !== null && part !== '')

    return (
      <article
        key={candidate.id}
        className="rounded-lg border border-velo-border bg-velo-card px-3 py-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-[13px] font-semibold text-velo-text">
              {title}
            </h3>
            <p className="mt-0.5 truncate text-[11px] text-velo-muted">
              {SOURCE_LABELS[candidate.source]}
              {details.length > 0 ? ` · ${details.join(' · ')}` : ''}
            </p>
          </div>
          <Badge tone="accent">{candidate.kind.toUpperCase()}</Badge>
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <Badge tone={protectionTone(candidate.protection)}>
            {protectionLabel(candidate.protection)}
          </Badge>

          {canDownload ? (
            <button
              type="button"
              disabled={pendingDownloadId !== null}
              onClick={() => void handleDownloadCandidate(candidate.id)}
              className="app-no-drag inline-flex h-8 items-center rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-3 text-xs font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pendingDownloadId === candidate.id ? 'Adding...' : 'Download direct file'}
            </button>
          ) : null}
        </div>

        {isProtected ? (
          <p className="mt-2 text-[11px] leading-relaxed text-velo-danger">
            This protected stream is not available for downloading.
          </p>
        ) : !canDownload && candidate.isAd ? (
          <p className="mt-2 text-[11px] leading-relaxed text-velo-muted">
            This ad is streamed inside the player, so there is no separate file to download.
          </p>
        ) : !canDownload ? (
          <p className="mt-2 text-[11px] leading-relaxed text-velo-muted">
            Streaming manifest or browser-only video. Use "Scan this page again" above.
          </p>
        ) : null}
      </article>
    )
  }

  return (
    <div className={`flex h-full flex-col ${fluid ? 'w-full' : 'w-[360px]'}`}>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-velo-border px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-sm font-semibold text-velo-text">{MODE_TITLES[mode]}</h2>

          <Badge tone="accent">
            {audioMode ? audioCount : imageMode ? imageCount : detectionCount} found
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onPopOut ? (
            <IconButton label="Open in separate window" onClick={onPopOut}>
              <PopOutIcon size={16} />
            </IconButton>
          ) : null}

          {onClose ? (
            <IconButton label="Close detection panel" onClick={onClose}>
              <CloseIcon size={16} />
            </IconButton>
          ) : null}
        </div>
      </div>

      {audioMode ? (
        <AudioDetectionPanel
          open={open}
          tab={activeTab}
          onCountChange={setAudioCount}
        />
      ) : imageMode ? (
        <ImageDetectionPanel
          open={open}
          tab={activeTab}
          onCountChange={setImageCount}
        />
      ) : (
        <>
      {/* Pinned area: its position never changes while new detections arrive. */}
      <div className="max-h-[50%] min-w-0 shrink-0 space-y-3 overflow-x-hidden overflow-y-auto border-b border-velo-border p-4">
        <p className="truncate text-xs text-velo-muted">
          Current tab:{' '}
          <span className="text-velo-text">
            {activeTab?.title ?? 'No active tab'}
          </span>
        </p>

        {activeTab ? (
          <section>
            <h3 className="mb-2 text-[11px] font-medium tracking-wider text-velo-muted uppercase">
              Download from this page
            </h3>
            <ExtractorPanel
              source={{ kind: 'tab', tabId: activeTab.id, hasPage: activeTab.hasPage }}
              autoScan={{
                open: open && !audioMode && !imageMode,
                pageKey: activeTab.hasPage ? `${activeTab.id}|${activeTab.url}` : null,
                loading: activeTab.loading
              }}
            />
          </section>
        ) : null}
      </div>

      {/* Scrolling area: only the detected list lives here. */}
      <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto p-4">
        <h3 className="text-[11px] font-medium tracking-wider text-velo-muted uppercase">
          Detected media ({detectionCount})
        </h3>

        {!activeTab ? (
          <EmptyMediaState
            title="No active tab"
            body="Open a browser tab to inspect its media."
          />
        ) : !activeTab.hasPage ? (
          <EmptyMediaState
            title="Open a website"
            body="Navigate to a page containing video or audio to inspect its media."
          />
        ) : !snapshot ? (
          <EmptyMediaState
            title="Media snapshot unavailable"
            body={
              browserStatus === 'unavailable'
                ? 'The browser engine is currently unavailable.'
                : 'The initial media snapshot has not arrived yet. Try reloading the page if detection does not become available.'
            }
          />
        ) : candidates.length === 0 && streamingActivities.length === 0 ? (
          <EmptyMediaState
            title="No media detected"
            body="No supported media or embedded streaming activity has been detected in this document. Try starting playback and checking again."
          />
        ) : (
          <div className="space-y-2" aria-live="off">
            {streamingActivities.map((activity) => (
              <article
                key={`streaming-${activity.provider}`}
                className="rounded-lg border border-velo-border bg-velo-card px-3 py-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate text-[13px] font-semibold text-velo-text">
                    {activity.provider === 'youtube'
                      ? 'YouTube embedded player'
                      : 'Embedded media player'}
                  </h3>
                  <Badge tone="accent">Streaming</Badge>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-velo-muted">
                  Playback activity only, not a direct file. Use "Scan this page again" above.
                </p>
              </article>
            ))}

            {content.map(card)}

            <AdSection count={ads.length}>
              {ads.map(card)}
            </AdSection>

            <p className="px-1 text-[11px] leading-relaxed text-velo-muted">
              Direct downloads request only the file itself, without browser cookies, login access or DRM bypass.
            </p>
          </div>
        )}

        <details className="rounded-lg border border-velo-border bg-velo-card">
          <summary className="cursor-pointer px-3 py-2.5 text-[11px] font-medium tracking-wider text-velo-muted uppercase">
            Detection sources
          </summary>
          <ul className="space-y-2 px-3 pb-3">
            {SOURCES.map((source) => (
              <li
                key={source.name}
                className="flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] text-velo-text">{source.name}</p>
                  <p className="truncate text-[11px] text-velo-muted">{source.detail}</p>
                </div>
                <Badge tone={source.active ? 'success' : 'neutral'}>
                  {source.active ? 'Active' : 'Planned'}
                </Badge>
              </li>
            ))}
          </ul>
        </details>
      </div>
        </>
      )}

      <div className="flex shrink-0 items-start gap-2.5 border-t border-velo-border p-4 text-[11px] leading-relaxed text-velo-muted">
        <ShieldIcon size={16} className="mt-0.5 shrink-0" />

        <p>
          {imageMode
            ? 'Only pictures the page itself shows or links are listed. VELO never uses your logins or bypasses paywalls and protection.'
            : 'HTML5 inspection does not verify protection status. VELO never bypasses DRM, paywalls or login restrictions.'}
        </p>
      </div>
    </div>
  )
}

/** The drawer beside the browser page. */
export function DetectionDrawer() {
  const open = useUiStore((state) => state.detectionOpen)
  const mode = useUiStore((state) => state.detectionMode)
  const close = useUiStore((state) => state.closeDetection)

  const popOut = (): void => {
    // The list moves to its own window; the drawer closes so the page gets its width back.
    window.velo.detection.popOut(mode)
    close()
  }

  return (
    <aside
      aria-label={MODE_TITLES[mode]}
      aria-hidden={!open}
      inert={!open}
      style={{ width: open ? 360 : 0 }}
      className={`shrink-0 overflow-hidden bg-velo-surface transition-[width] duration-200 ease-out ${
        open ? 'border-l border-velo-border' : ''
      }`}
    >
      <DetectionView mode={mode} open={open} onClose={close} onPopOut={popOut} />
    </aside>
  )
}
