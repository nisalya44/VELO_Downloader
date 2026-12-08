import { useState } from 'react'
import { formatBytes } from '../lib/format'
import {
  formatMediaDuration,
  formatMediaResolution
} from '../lib/mediaPresentation'
import { useMediaStore } from '../stores/mediaStore'
import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'
import { ExtractorPanel } from './ExtractorPanel'
import { CloseIcon, FilmIcon, ShieldIcon } from './ui/Icons'
import { Badge, IconButton } from './ui/primitives'
import type {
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

export function DetectionDrawer() {
  const open = useUiStore((state) => state.detectionOpen)
  const close = useUiStore((state) => state.closeDetection)
  const showNotice = useUiStore((state) => state.showNotice)
  const [pendingDownloadId, setPendingDownloadId] = useState<string | null>(null)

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
  const detectionCount = candidates.length + streamingActivities.length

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

  return (
    <aside
      aria-label="Media detection"
      aria-hidden={!open}
      inert={!open}
      style={{ width: open ? 360 : 0 }}
      className={`shrink-0 overflow-hidden bg-velo-surface transition-[width] duration-200 ease-out ${
        open ? 'border-l border-velo-border' : ''
      }`}
    >
      <div className="flex h-full w-[360px] flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-velo-border px-4">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="text-sm font-semibold text-velo-text">
              Media detection
            </h2>

            <Badge tone="accent">
              {detectionCount} found
            </Badge>
          </div>

          <IconButton label="Close detection panel" onClick={close}>
            <CloseIcon size={16} />
          </IconButton>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          <p className="truncate text-xs text-velo-muted">
            Current tab:{' '}
            <span className="text-velo-text">
              {activeTab?.title ?? 'No active tab'}
            </span>
          </p>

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
            <div className="space-y-3" aria-live="polite">
              {streamingActivities.map((activity) => (
                <article
                  key={`streaming-${activity.provider}`}
                  className="rounded-xl border border-velo-border bg-velo-card p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-velo-text">
                        Embedded streaming activity
                      </h3>

                      <p className="mt-1 text-[11px] text-velo-muted">
                        {activity.provider === 'youtube'
                          ? 'YouTube embedded player'
                          : 'Embedded media player'}
                      </p>
                    </div>

                    <Badge tone="accent">
                      Streaming
                    </Badge>
                  </div>

                  <div className="mt-3 rounded-lg border border-velo-border bg-velo-surface px-3 py-3">
                    <p className="text-xs font-medium text-velo-text">
                      Playback requests observed
                    </p>

                    <p className="mt-1 text-[11px] leading-relaxed text-velo-muted">
                      VELO recognized an embedded player streaming request pattern.
                      Repeated requests are aggregated into this single activity.
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-velo-border pt-3">
                    <p className="text-[11px] text-velo-muted">
                      Protection status
                    </p>

                    <Badge tone="warning">
                      Not verified
                    </Badge>
                  </div>

                  <p className="mt-2 text-[11px] leading-relaxed text-velo-muted">
                    This is an informational activity signal, not a direct media
                    file or a download candidate. VELO does not bypass DRM or
                    protected playback.
                  </p>
                </article>
              ))}

              {candidates.map((candidate) => {
                const isVideo = candidate.kind === 'video'
                const isProtected =
                  candidate.protection === 'drm-protected'

                const title =
                  candidate.title ??
                  (isVideo
                    ? 'Video'
                    : candidate.kind === 'audio'
                      ? 'Audio'
                      : 'Media')

                const format =
                  candidate.mimeType ??
                  candidate.container?.toUpperCase() ??
                  'Format unknown'

                const resolution = formatMediaResolution(
                  candidate.kind,
                  candidate.width,
                  candidate.height
                )

                return (
                  <article
                    key={candidate.id}
                    className="rounded-xl border border-velo-border bg-velo-card p-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-velo-text">
                          {title}
                        </h3>

                        <p className="mt-1 truncate text-[11px] text-velo-muted">
                          {SOURCE_LABELS[candidate.source]}
                        </p>
                      </div>

                      <Badge tone="accent">
                        {candidate.kind.toUpperCase()}
                      </Badge>
                    </div>

                    <div className="mt-3 rounded-lg border border-velo-border bg-velo-surface px-3 py-2">
                      <p className="text-[10px] tracking-wider text-velo-muted uppercase">
                        Format
                      </p>

                      <p className="mt-1 truncate text-xs font-medium text-velo-text">
                        {format}
                      </p>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3">
                      {resolution !== null ? (
                        <div className="min-w-0">
                          <p className="text-[10px] text-velo-muted">
                            Resolution
                          </p>
                          <p className="mt-1 truncate text-xs text-velo-text">
                            {resolution}
                          </p>
                        </div>
                      ) : null}

                      <div className="min-w-0">
                        <p className="text-[10px] text-velo-muted">
                          Duration
                        </p>
                        <p className="mt-1 text-xs text-velo-text">
                          {formatMediaDuration(candidate.durationSeconds)}
                        </p>
                      </div>

                      <div className="min-w-0">
                        <p className="text-[10px] text-velo-muted">
                          File size
                        </p>
                        <p className="mt-1 text-xs text-velo-text">
                          {formatBytes(candidate.sizeBytes)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-velo-border pt-3">
                      <p className="text-[11px] text-velo-muted">
                        Protection
                      </p>

                      <Badge tone={protectionTone(candidate.protection)}>
                        {protectionLabel(candidate.protection)}
                      </Badge>
                    </div>

                    {isProtected ? (
                      <p className="mt-2 text-[11px] leading-relaxed text-velo-danger">
                        This protected stream is not available for downloading.
                      </p>
                    ) : (candidate.source === 'network' || (candidate.source === 'html5' && (candidate.mimeType?.startsWith('video/') || candidate.mimeType?.startsWith('audio/')))) ? (
                      <div className="mt-3 space-y-2">
                        <button
                          type="button"
                          disabled={pendingDownloadId !== null}
                          onClick={() => void handleDownloadCandidate(candidate.id)}
                          className="app-no-drag inline-flex h-9 items-center rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-3 text-xs font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {pendingDownloadId === candidate.id ? 'Adding...' : 'Download direct file'}
                        </button>
                        <p className="text-[11px] leading-relaxed text-velo-muted">
                          Protection is not verified. VELO requests only this direct HTTP(S) file, without browser cookies, login access or DRM bypass.
                        </p>
                      </div>
                    ) : (
                      <p className="mt-2 text-[11px] leading-relaxed text-velo-muted">
                        Only direct HTTP(S) media files can be queued. Streaming manifests and browser blob URLs are not downloaded.
                      </p>
                    )}
                  </article>
                )
              })}
            </div>
          )}

          {activeTab ? (
            <section>
              <h3 className="mb-2 text-[11px] font-medium tracking-wider text-velo-muted uppercase">
                Download from this page
              </h3>
              <ExtractorPanel source={{ kind: 'tab', tabId: activeTab.id, hasPage: activeTab.hasPage }} />
            </section>
          ) : null}

          <section>
            <h3 className="mb-2 text-[11px] font-medium tracking-wider text-velo-muted uppercase">
              Detection sources
            </h3>

            <ul className="space-y-2">
              {SOURCES.map((source) => (
                <li
                  key={source.name}
                  className="flex items-center justify-between gap-3 rounded-lg border border-velo-border bg-velo-card px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] text-velo-text">
                      {source.name}
                    </p>

                    <p className="truncate text-[11px] text-velo-muted">
                      {source.detail}
                    </p>
                  </div>

                  <Badge tone={source.active ? 'success' : 'neutral'}>
                    {source.active ? 'Active' : 'Planned'}
                  </Badge>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="flex shrink-0 items-start gap-2.5 border-t border-velo-border p-4 text-[11px] leading-relaxed text-velo-muted">
          <ShieldIcon size={16} className="mt-0.5 shrink-0" />

          <p>
            HTML5 inspection does not verify protection status. VELO never
            bypasses DRM, paywalls or login restrictions.
          </p>
        </div>
      </div>
    </aside>
  )
}