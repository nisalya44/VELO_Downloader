import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { ExtractorProbeView, ExtractorStatus } from '@shared/extractor'
import { validateStartAt } from '@shared/schedule'
import { formatMediaDuration } from '../lib/mediaPresentation'
import { describeWhen } from '../lib/scheduleFormat'
import { useUiStore } from '../stores/uiStore'
import { PlaylistPicker } from './PlaylistPicker'
import { StartLaterField } from './StartLaterField'
import { AlertIcon, DownloadIcon, SearchIcon } from './ui/Icons'
import { Badge, fieldClass } from './ui/primitives'
import { CheckOption } from './ui/CheckOption'
import { AdSection } from './AdSection'
import { announceAds, splitAds } from '../lib/ads'

export type ExtractorSource =
  | { kind: 'tab'; tabId: string; hasPage: boolean }
  | { kind: 'url' }

/**
 * Makes the tab version scan by itself, like the audio panel: when the panel is opened and again
 * when the page changes. Without it the person has to press the button.
 */
export interface ExtractorAutoScan {
  open: boolean
  /** Identifies the loaded page (tab and address). Null while there is no page to scan. */
  pageKey: string | null
  loading: boolean
}

type Phase = 'idle' | 'checking' | 'ready' | 'adding'

const ORIGIN_LABEL: Record<ExtractorProbeView['origin'], string> = {
  detected: 'Video on this page',
  embedded: 'Embedded player',
  page: 'This page',
  link: 'Link'
}

function errorText(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback
  // Electron wraps IPC errors as "Error invoking remote method '...': Error: <message>".
  const cleaned = error.message.replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '').trim()
  return cleaned === '' ? fallback : cleaned
}

/**
 * Universal link downloader. Checks a page (YouTube and many other sites) or a pasted
 * link with the extraction engine, then queues the chosen quality. The renderer only
 * ever sees a title, thumbnail and quality list; the real URL stays in the main process.
 */
export function ExtractorPanel({ source, autoScan }: { source: ExtractorSource; autoScan?: ExtractorAutoScan }) {
  const showNotice = useUiStore((state) => state.showNotice)
  const [status, setStatus] = useState<ExtractorStatus | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [link, setLink] = useState('')
  const [results, setResults] = useState<ExtractorProbeView[]>([])
  const [selectedProbe, setSelectedProbe] = useState('')
  const [optionId, setOptionId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [captionIds, setCaptionIds] = useState<string[]>([])
  const [thumbnailId, setThumbnailId] = useState('')
  /** Put the site's thumbnail inside the finished file. Off keeps the file exactly as downloaded. */
  const [mergeThumbnail, setMergeThumbnail] = useState(true)
  /** When set, the download is held and starts at this time (epoch ms). Null starts it right away. */
  const [startAt, setStartAt] = useState<number | null>(null)
  /** Ticked playlist tracks for the chosen result. Null means every track. */
  const [trackIds, setTrackIds] = useState<string[] | null>(null)

  const tabKey = source.kind === 'tab' ? source.tabId : null
  /** Only the newest check may show its answer. */
  const latestCheck = useRef(0)
  const scannedPage = useRef<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.velo.extractor
      .getStatus()
      .then((next) => {
        if (!cancelled) setStatus(next)
      })
      .catch(() => {
        if (!cancelled) setStatus(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // A different tab means a different page: drop any earlier result.
  useEffect(() => {
    latestCheck.current += 1
    setResults([])
    setSelectedProbe('')
    setError(null)
    setPhase('idle')
  }, [tabKey])

  // Caption choices belong to one result.
  useEffect(() => {
    setCaptionIds([])
    setThumbnailId('')
    setTrackIds(null)
  }, [selectedProbe])

  const choose = (view: ExtractorProbeView): void => {
    setSelectedProbe(view.probeId)
    setOptionId(view.options[0]?.id ?? '')
  }

  const check = useCallback(async (force = false): Promise<void> => {
    if (!force && (phase === 'checking' || phase === 'adding')) return
    const request = ++latestCheck.current
    setPhase('checking')
    setError(null)
    setResults([])
    setSelectedProbe('')
    try {
      const found =
        source.kind === 'tab'
          ? await window.velo.extractor.probeTab(source.tabId)
          : [await window.velo.extractor.probeUrl(link)]
      if (request !== latestCheck.current) return
      setResults(found)
      // An ad is never chosen for the person; they pick one themselves if they want it.
      const first = splitAds(found).content[0]
      setSelectedProbe(first?.probeId ?? '')
      setOptionId(first?.options[0]?.id ?? '')
      setPhase('ready')
      announceAds(splitAds(found).ads.length, 'video')
    } catch (caught) {
      if (request !== latestCheck.current) return
      setError(errorText(caught, 'This link could not be checked.'))
      setPhase('idle')
    }
  }, [phase, source, link])

  const autoOpen = autoScan?.open ?? false
  const autoPageKey = autoScan?.pageKey ?? null
  const autoLoading = autoScan?.loading ?? false
  const autoEnabled = autoScan !== undefined && source.kind === 'tab'

  useEffect(() => {
    if (!autoEnabled) return
    // A different page means different videos: drop the old list.
    if (scannedPage.current !== null && scannedPage.current !== autoPageKey) {
      scannedPage.current = null
      latestCheck.current += 1
      setResults([])
      setSelectedProbe('')
      setError(null)
      setPhase('idle')
    }
    if (!autoOpen || autoPageKey === null || autoLoading || scannedPage.current === autoPageKey) return
    // Without the engine there is nothing to scan with; the notice above already says so.
    if (phase === 'adding' || (status !== null && !status.available)) return
    scannedPage.current = autoPageKey
    void check(true)
  }, [autoEnabled, autoOpen, autoPageKey, autoLoading, phase, status, check])

  const add = async (mode: 'media' | 'captions' | 'thumbnail' = 'media'): Promise<void> => {
    const captionsOnly = mode === 'captions'
    if (view === null || (optionId === '' && mode === 'media') || phase !== 'ready') return
    if (view.kind === 'playlist' && pickedTracks.length === 0) {
      setError('Tick at least one video first.')
      return
    }
    if (startAt !== null) {
      const problem = validateStartAt(startAt, Date.now())
      if (problem !== null) {
        setError(problem)
        return
      }
    }
    // What the notice says: queued now, or scheduled for later.
    const queued = (what: string): string =>
      startAt === null ? `Added ${what} to the download queue.` : `Scheduled ${what} to start ${describeWhen(startAt, Date.now())}.`
    setError(null)
    setPhase('adding')
    try {
      const items = await window.velo.extractor.addFromProbe({
        probeId: view.probeId,
        optionId: captionsOnly ? 's-only' : mode === 'thumbnail' ? thumbnailId || view.thumbnails[0]?.id || '' : optionId,
        // Captions go with a video or an audio file alike (audio keeps them as .srt files beside it).
        captionIds,
        embedThumbnail: mergeThumbnail,
        ...(startAt !== null ? { startAt } : {}),
        ...(view.kind === 'playlist' ? { entryIds: pickedTracks } : {})
      })
      if (mode !== 'media') {
        // The video itself can still be downloaded from the same check.
        showNotice(queued(items.length === 1 ? (items[0]?.fileName ?? 'the file') : `${items.length} files`))
        setPhase('ready')
        return
      }
      // The chosen result is used up; the others stay available for another download.
      const remaining = results.filter((entry) => entry.probeId !== view.probeId)
      setResults(remaining)
      const nextView = splitAds(remaining).content[0]
      setSelectedProbe(nextView?.probeId ?? '')
      setOptionId(nextView?.options[0]?.id ?? '')
      showNotice(
        queued(
          items.length === 1
            ? (items[0]?.fileName ?? 'the video')
            : `${items.length} ${captionsOnly ? 'caption files' : 'videos'}`
        )
      )
      setLink('')
      setPhase(remaining.length > 0 ? 'ready' : 'idle')
    } catch (caught) {
      setError(errorText(caught, 'This download could not be queued.'))
      setPhase('ready')
    }
  }

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault()
    void check()
  }

  const busy = phase === 'checking' || phase === 'adding'
  const engineMissing = status !== null && !status.available
  const canCheck = source.kind === 'tab' ? source.hasPage : link.trim() !== ''
  const view = results.find((entry) => entry.probeId === selectedProbe) ?? null
  const selected = view?.options.find((option) => option.id === optionId) ?? null
  const pickedTracks = trackIds ?? view?.entries.map((entry) => entry.id) ?? []
  const { content, ads } = splitAds(results)

  const resultButton = (entry: ExtractorProbeView) => {
    const active = entry.probeId === selectedProbe
    return (
      <button
        key={entry.probeId}
        type="button"
        role="radio"
        aria-checked={active}
        disabled={busy}
        onClick={() => choose(entry)}
        className={`app-no-drag flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-50 ${
          active ? 'border-velo-accent bg-velo-accent/10' : 'border-velo-border bg-velo-card hover:border-velo-accent/50'
        }`}
      >
        <span className="min-w-0">
          <span className="line-clamp-1 block text-xs font-medium text-velo-text">{entry.title}</span>
          <span className="block truncate text-[11px] text-velo-muted">
            {entry.kind === 'playlist'
              ? `Playlist / Mix - ${entry.entryCount} videos${entry.totalCount !== undefined ? ` of ${entry.totalCount}` : ''}`
              : ORIGIN_LABEL[entry.origin]}
            {entry.site ? ` - ${entry.site}` : ''}
          </span>
        </span>
        <span className="shrink-0 text-xs font-semibold text-velo-text">
          {entry.kind === 'playlist'
            ? `${entry.entryCount} videos`
            : entry.durationSeconds !== null ? formatMediaDuration(entry.durationSeconds) : 'Length unknown'}
        </span>
      </button>
    )
  }

  return (
    <div className="space-y-3">
      {engineMissing ? (
        <div className="flex gap-2.5 rounded-lg border border-velo-warning/40 bg-velo-warning/10 px-3 py-2.5 text-[11px] leading-relaxed text-velo-text">
          <AlertIcon size={16} className="mt-0.5 shrink-0" />
          <p>{status?.message}</p>
        </div>
      ) : status?.message ? (
        <p className="text-[11px] leading-relaxed text-velo-muted">{status.message}</p>
      ) : null}

      {source.kind === 'url' ? (
        <form onSubmit={onSubmit} className="flex gap-2">
          <label className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-velo-border bg-velo-card px-3 text-velo-muted transition-colors focus-within:border-velo-accent focus-within:text-velo-text">
            <SearchIcon size={16} className="shrink-0" />
            <input
              type="text"
              value={link}
              spellCheck={false}
              autoComplete="off"
              placeholder="Paste a YouTube or other video link"
              aria-label="Video link"
              onChange={(event) => setLink(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-sm text-velo-text outline-none select-text placeholder:text-velo-muted"
            />
          </label>
          <button
            type="submit"
            disabled={busy || !canCheck || engineMissing}
            className="app-no-drag inline-flex h-9 shrink-0 items-center rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-4 text-sm font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {phase === 'checking' ? 'Checking...' : 'Check link'}
          </button>
        </form>
      ) : (
        <button
          type="button"
          disabled={busy || !canCheck || engineMissing}
          onClick={() => void check()}
          className="app-no-drag inline-flex h-9 items-center rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-3 text-xs font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {phase === 'checking' ? 'Looking for videos...' : autoEnabled ? 'Scan this page again' : 'Find downloads on this page'}
        </button>
      )}

      {error !== null ? (
        <p role="alert" className="text-[11px] leading-relaxed text-velo-danger">
          {error}
        </p>
      ) : null}

      {source.kind === 'tab' && results.length === 0 && phase === 'idle' ? (
        <p className="text-[11px] leading-relaxed text-velo-muted">
          {autoEnabled
            ? 'Missing something? For a movie or episode, start playing it, wait a few seconds, then scan again. VELO can then see the real video, not just the trailer.'
            : 'For a movie or episode, start playing it first, then click the button. VELO can then see the real video, not just the trailer.'}
        </p>
      ) : null}

      {content.length > 1 || (content.length === 1 && ads.length > 0) ? (
        <div role="radiogroup" aria-label="Videos found" className="space-y-1.5">
          <p className="text-[10px] tracking-wider text-velo-muted uppercase">
            {content.length} video{content.length === 1 ? '' : 's'} found{content.length > 1 ? ' - pick one' : ''}
          </p>
          {content.map(resultButton)}
        </div>
      ) : null}

      {ads.length > 0 && content.length === 0 ? (
        <p className="text-[11px] leading-relaxed text-velo-muted">
          Only ads were found so far. Press play on the video you want, wait for the ad to finish, then scan again.
        </p>
      ) : null}

      <AdSection count={ads.length}>
        <div role="radiogroup" aria-label="Ads found" className="space-y-1.5">
          {ads.map(resultButton)}
        </div>
      </AdSection>

      {results.length > 0 && results.every((entry) => entry.origin === 'embedded') ? (
        <p className="text-[11px] leading-relaxed text-velo-muted">
          Only embedded players were found. If you wanted the full movie, press play on it, wait a few seconds, then click the button again.
        </p>
      ) : null}

      {view !== null ? (
        <article className="min-w-0 rounded-xl border border-velo-border bg-velo-card p-3" aria-live="polite">
          <div className="flex gap-3">
            {view.thumbnailUrl !== null && view.thumbnailUrl.startsWith('data:image/') ? (
              <img
                src={view.thumbnailUrl}
                alt=""
                className="h-16 w-28 shrink-0 rounded-lg border border-velo-border object-cover"
              />
            ) : null}
            <div className="min-w-0 flex-1">
              <h3 className="line-clamp-2 text-sm font-semibold text-velo-text">{view.title}</h3>
              <p className="mt-1 truncate text-[11px] text-velo-muted">
                {[view.site, view.uploader, view.durationSeconds !== null ? formatMediaDuration(view.durationSeconds) : null]
                  .filter((part): part is string => part !== null)
                  .join(' - ')}
              </p>
              {view.kind === 'playlist' ? (
                <div className="mt-1.5">
                  <Badge tone="accent">Playlist - {view.entryCount}
                    {view.totalCount !== undefined ? ` of ${view.totalCount}` : ''} videos</Badge>
                </div>
              ) : null}
            </div>
          </div>

          {view.kind === 'playlist' ? (
            <PlaylistPicker
              noun="videos"
              entries={view.entries}
              selected={pickedTracks}
              disabled={busy}
              onChange={setTrackIds}
            />
          ) : null}

          <div className="mt-3 space-y-1.5">
            <label htmlFor="extractor-quality" className="text-[10px] tracking-wider text-velo-muted uppercase">
              Quality
            </label>
            <select
              id="extractor-quality"
              value={optionId}
              disabled={busy}
              onChange={(event) => setOptionId(event.target.value)}
              className={`${fieldClass} w-full`}
            >
              {view.options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                  {option.detail ? ` - ${option.detail}` : ''}
                </option>
              ))}
            </select>
          </div>

          {selected !== null ? (
            view.captions.length > 0 ? (
              <fieldset disabled={busy} className="mt-3 min-w-0 space-y-1.5">
                <legend className="text-[10px] tracking-wider text-velo-muted uppercase">Captions (SRT)</legend>
                <div className="max-h-40 min-w-0 space-y-0.5 overflow-x-hidden overflow-y-auto rounded-lg border border-velo-border bg-velo-bg/40 p-1">
                  {view.captions.map((caption) => (
                    <CheckOption
                      key={caption.id}
                      checked={captionIds.includes(caption.id)}
                      onChange={(checked) =>
                        setCaptionIds((current) =>
                          checked
                            ? [...current, caption.id].slice(0, 20)
                            : current.filter((id) => id !== caption.id)
                        )
                      }
                    >
                      {caption.label}
                    </CheckOption>
                  ))}
                </div>
              </fieldset>
            ) : (
              <p className="mt-3 text-[11px] text-velo-muted">No captions were found for this video.</p>
            )
          ) : null}

          <div className="mt-3">
            <CheckOption
              checked={mergeThumbnail}
              disabled={busy}
              onChange={setMergeThumbnail}
              description="Turn off to save the video exactly as downloaded, with no cover picture added."
            >
              Merge thumbnail into the file
            </CheckOption>
          </div>

          <div className="mt-3">
            <StartLaterField value={startAt} onChange={setStartAt} disabled={busy} />
          </div>

          <button
            type="button"
            disabled={busy || selected === null || (view.kind === 'playlist' && pickedTracks.length === 0)}
            onClick={() => void add()}
            className="app-no-drag mt-3 inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-3 text-xs font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <DownloadIcon size={14} />
            {phase === 'adding'
              ? 'Adding...'
              : view.kind === 'playlist'
                ? pickedTracks.length === 0
                  ? 'Select at least one video'
                  : pickedTracks.length === view.entries.length
                    ? `Download whole playlist (${pickedTracks.length} videos)`
                    : `Download ${pickedTracks.length} selected`
                : 'Download'}
          </button>

          {view.captions.length > 0 ? (
            <button
              type="button"
              disabled={busy || captionIds.length === 0}
              onClick={() => void add('captions')}
              className="app-no-drag mt-2 inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-velo-border px-3 text-xs font-medium text-velo-text transition-colors hover:border-velo-accent/50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {captionIds.length === 0
                ? 'Tick captions to download them without the video'
                : `Download ${captionIds.length} caption${captionIds.length === 1 ? '' : 's'} only (SRT)`}
            </button>
          ) : null}

          {view.thumbnails.length > 0 ? (
            <div className="mt-3 space-y-1.5">
              <label htmlFor="extractor-thumbnail" className="text-[10px] tracking-wider text-velo-muted uppercase">
                Thumbnail picture
              </label>
              <select
                id="extractor-thumbnail"
                value={thumbnailId || view.thumbnails[0]?.id || ''}
                disabled={busy}
                onChange={(event) => setThumbnailId(event.target.value)}
                className={`${fieldClass} w-full`}
              >
                {view.thumbnails.map((picture) => (
                  <option key={picture.id} value={picture.id}>
                    {picture.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void add('thumbnail')}
                className="app-no-drag inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-velo-border px-3 text-xs font-medium text-velo-text transition-colors hover:border-velo-accent/50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {view.kind === 'playlist' ? `Download ${pickedTracks.length} thumbnail${pickedTracks.length === 1 ? '' : 's'} only` : 'Download thumbnail only'}
              </button>
            </div>
          ) : null}

          <p className="mt-2 text-[11px] leading-relaxed text-velo-muted">
            VELO downloads publicly available media only. It does not use your browser cookies or logins and never bypasses DRM.
          </p>
        </article>
      ) : null}
    </div>
  )
}
