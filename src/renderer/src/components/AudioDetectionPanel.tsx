import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExtractorProbeView } from '@shared/extractor'
import { validateStartAt } from '@shared/schedule'
import { formatMediaDuration } from '../lib/mediaPresentation'
import { describeWhen } from '../lib/scheduleFormat'
import { useUiStore } from '../stores/uiStore'
import { PlaylistPicker } from './PlaylistPicker'
import { StartLaterField } from './StartLaterField'
import { CheckIcon, DownloadIcon } from './ui/Icons'
import { fieldClass } from './ui/primitives'

interface AudioDetectionPanelProps {
  open: boolean
  tab: { id: string; url: string; title: string; hasPage: boolean; loading: boolean } | null
  onCountChange: (count: number) => void
}

function errorText(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback
  const cleaned = error.message.replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '').trim()
  return cleaned === '' ? fallback : cleaned
}

function sourceLabel(view: ExtractorProbeView): string {
  if (view.kind === 'playlist') return `Playlist - ${view.entryCount}${view.totalCount !== undefined ? ` of ${view.totalCount}` : ''} tracks`
  if (view.options.some((option) => option.id === 'a-direct')) return 'Audio file'
  return view.origin === 'embedded' ? 'Sound from embedded video' : 'Sound from video'
}

/**
 * Lists every audio the current page can offer, including the sound of its videos. It scans when
 * the panel is opened and again when the page changes. Source URLs stay in the main process.
 */
export function AudioDetectionPanel({ open, tab, onCountChange }: AudioDetectionPanelProps) {
  const showNotice = useUiStore((state) => state.showNotice)
  const [results, setResults] = useState<ExtractorProbeView[]>([])
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [pictures, setPictures] = useState<Record<string, string>>({})
  const [captionPicks, setCaptionPicks] = useState<Record<string, string[]>>({})
  /** Ticked playlist tracks per result. Missing means every track. */
  const [trackPicks, setTrackPicks] = useState<Record<string, string[]>>({})
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set())
  /** Put the site's thumbnail inside each audio file. Off keeps the file exactly as downloaded. */
  const [mergeThumbnail, setMergeThumbnail] = useState(true)
  /** When set, downloads are held and start at this time (epoch ms). Null starts them right away. */
  const [startAt, setStartAt] = useState<number | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Only the newest scan may show its answer. */
  const latestScan = useRef(0)
  const scannedPage = useRef<string | null>(null)

  const tabId = tab?.id ?? null
  const hasPage = tab?.hasPage ?? false
  const loading = tab?.loading ?? false
  const pageKey = tab && tab.hasPage ? `${tab.id}|${tab.url}` : null

  const reset = useCallback((): void => {
    latestScan.current += 1
    setResults([])
    setChoices({})
    setCaptionPicks({})
    setTrackPicks({})
    setAdded(new Set())
    setError(null)
    setScanning(false)
  }, [])

  const scan = useCallback(async (): Promise<void> => {
    if (tabId === null) return
    reset()
    const request = latestScan.current
    setScanning(true)
    try {
      const found = await window.velo.extractor.probeTabAudio(tabId)
      if (request === latestScan.current) setResults(found)
    } catch (caught) {
      if (request === latestScan.current) setError(errorText(caught, 'This page could not be checked.'))
    } finally {
      if (request === latestScan.current) setScanning(false)
    }
  }, [tabId, reset])

  useEffect(() => {
    // A different page means different audio: drop the old list.
    if (scannedPage.current !== null && scannedPage.current !== pageKey) {
      scannedPage.current = null
      reset()
    }
    if (!open || pageKey === null || loading || scannedPage.current === pageKey) return
    scannedPage.current = pageKey
    void scan()
  }, [open, pageKey, loading, scan, reset])

  useEffect(() => {
    onCountChange(results.length)
  }, [results.length, onCountChange])

  /** A start time that has already passed is refused here, before anything is queued. */
  const startProblem = (): string | null => (startAt === null ? null : validateStartAt(startAt, Date.now()))

  /** What the notice says: queued now, or scheduled for later. */
  const queuedNotice = (what: string): string =>
    startAt === null ? `Added ${what} to the download queue.` : `Scheduled ${what} to start ${describeWhen(startAt, Date.now())}.`

  const addPicture = async (view: ExtractorProbeView): Promise<void> => {
    const optionId = pictures[view.probeId] ?? view.thumbnails[0]?.id
    if (optionId === undefined || adding !== null) return
    const tracks = trackPicks[view.probeId] ?? view.entries.map((entry) => entry.id)
    if (view.kind === 'playlist' && tracks.length === 0) {
      setError('Tick at least one track first.')
      return
    }
    const problem = startProblem()
    if (problem !== null) {
      setError(problem)
      return
    }
    setAdding(view.probeId)
    setError(null)
    try {
      const items = await window.velo.extractor.addFromProbe({
        probeId: view.probeId,
        optionId,
        ...(startAt !== null ? { startAt } : {}),
        ...(view.kind === 'playlist' ? { entryIds: tracks } : {})
      })
      showNotice(
        queuedNotice(items.length === 1 ? (items[0]?.fileName ?? 'the thumbnail') : `${items.length} thumbnails`)
      )
    } catch (caught) {
      setError(errorText(caught, 'This thumbnail could not be queued.'))
    } finally {
      setAdding(null)
    }
  }

  const add = async (view: ExtractorProbeView): Promise<void> => {
    const optionId = choices[view.probeId] ?? view.options[0]?.id
    if (optionId === undefined || adding !== null) return
    const tracks = trackPicks[view.probeId] ?? view.entries.map((entry) => entry.id)
    if (view.kind === 'playlist' && tracks.length === 0) {
      setError('Tick at least one track first.')
      return
    }
    const problem = startProblem()
    if (problem !== null) {
      setError(problem)
      return
    }
    setAdding(view.probeId)
    setError(null)
    try {
      const items = await window.velo.extractor.addFromProbe({
        probeId: view.probeId,
        optionId,
        captionIds: captionPicks[view.probeId] ?? [],
        embedThumbnail: mergeThumbnail,
        ...(startAt !== null ? { startAt } : {}),
        ...(view.kind === 'playlist' ? { entryIds: tracks } : {})
      })
      setAdded((current) => new Set(current).add(view.probeId))
      showNotice(queuedNotice(items.length === 1 ? (items[0]?.fileName ?? 'the audio') : `${items.length} audio files`))
    } catch (caught) {
      setError(errorText(caught, 'This audio could not be queued.'))
    } finally {
      setAdding(null)
    }
  }

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
      <p className="truncate text-xs text-velo-muted">
        Current tab: <span className="text-velo-text">{tab?.title ?? 'No active tab'}</span>
      </p>

      <button
        type="button"
        disabled={!hasPage || scanning}
        onClick={() => void scan()}
        className="app-no-drag inline-flex h-9 items-center rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-3 text-xs font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {scanning ? 'Looking for audio...' : 'Scan this page again'}
      </button>

      {error !== null ? (
        <p role="alert" className="text-[11px] leading-relaxed text-velo-danger">
          {error}
        </p>
      ) : null}

      {!hasPage ? (
        <p className="text-[11px] leading-relaxed text-velo-muted">Open a website to find its audio.</p>
      ) : null}

      {results.map((view) => {
        const done = added.has(view.probeId)
        const tracks = trackPicks[view.probeId] ?? view.entries.map((entry) => entry.id)
        return (
          <article key={view.probeId} className="rounded-lg border border-velo-border bg-velo-card px-3 py-2.5">
            <h3 className="line-clamp-2 text-[13px] font-semibold text-velo-text">{view.title}</h3>
            <p className="mt-0.5 truncate text-[11px] text-velo-muted">
              {[
                sourceLabel(view),
                view.site,
                view.durationSeconds !== null ? formatMediaDuration(view.durationSeconds) : null
              ]
                .filter((part): part is string => part !== null)
                .join(' · ')}
            </p>
            {view.kind === 'playlist' && !done ? (
              <PlaylistPicker
                noun="tracks"
                entries={view.entries}
                selected={tracks}
                disabled={adding !== null}
                onChange={(next) => setTrackPicks((current) => ({ ...current, [view.probeId]: next }))}
              />
            ) : null}
            <div className="mt-2 flex flex-col gap-2">
              <select
                aria-label={`Audio format for ${view.title}`}
                value={choices[view.probeId] ?? view.options[0]?.id ?? ''}
                disabled={done || adding !== null}
                onChange={(event) => setChoices((current) => ({ ...current, [view.probeId]: event.target.value }))}
                className={`${fieldClass} w-full`}
              >
                {view.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                    {option.detail ? ` - ${option.detail}` : ''}
                  </option>
                ))}
              </select>
              <label className="app-no-drag flex items-center gap-2 text-xs text-velo-text">
                <input
                  type="checkbox"
                  checked={mergeThumbnail}
                  disabled={done || adding !== null}
                  onChange={(event) => setMergeThumbnail(event.target.checked)}
                />
                <span>Merge thumbnail into the file</span>
              </label>
              <StartLaterField value={startAt} onChange={setStartAt} disabled={done || adding !== null} />
              <button
                type="button"
                disabled={done || adding !== null || (view.kind === 'playlist' && tracks.length === 0)}
                onClick={() => void add(view)}
                className="app-no-drag inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-3 text-xs font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {done ? <CheckIcon size={14} /> : <DownloadIcon size={14} />}
                {done
                  ? 'Added'
                  : adding === view.probeId
                    ? 'Adding...'
                    : view.kind === 'playlist'
                      ? tracks.length === view.entries.length
                        ? `Download whole playlist (${tracks.length})`
                        : `Download ${tracks.length} selected`
                      : 'Download'}
              </button>
            </div>
            {view.captions.length > 0 && !done ? (
              <fieldset disabled={adding !== null} className="mt-2 space-y-1.5 border-t border-velo-border pt-2">
                <legend className="text-[10px] tracking-wider text-velo-muted uppercase">
                  Captions (SRT, saved beside the audio)
                </legend>
                <div className="max-h-28 space-y-1 overflow-y-auto rounded-lg border border-velo-border px-3 py-2">
                  {view.captions.map((caption) => {
                    const picked = captionPicks[view.probeId] ?? []
                    return (
                      <label key={caption.id} className="app-no-drag flex items-center gap-2 text-xs text-velo-text">
                        <input
                          type="checkbox"
                          checked={picked.includes(caption.id)}
                          onChange={(event) =>
                            setCaptionPicks((current) => ({
                              ...current,
                              [view.probeId]: event.target.checked
                                ? [...picked, caption.id].slice(0, 20)
                                : picked.filter((id) => id !== caption.id)
                            }))
                          }
                        />
                        <span className="min-w-0 truncate">{caption.label}</span>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            ) : null}
            {view.thumbnails.length > 0 && !done ? (
              <div className="mt-2 flex flex-col gap-2 border-t border-velo-border pt-2">
                <select
                  aria-label={`Thumbnail size for ${view.title}`}
                  value={pictures[view.probeId] ?? view.thumbnails[0]?.id ?? ''}
                  disabled={adding !== null}
                  onChange={(event) => setPictures((current) => ({ ...current, [view.probeId]: event.target.value }))}
                  className={`${fieldClass} w-full`}
                >
                  {view.thumbnails.map((picture) => (
                    <option key={picture.id} value={picture.id}>
                      Thumbnail - {picture.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={adding !== null}
                  onClick={() => void addPicture(view)}
                  className="app-no-drag inline-flex h-9 w-full items-center justify-center rounded-lg border border-velo-border px-3 text-xs font-medium text-velo-text transition-colors hover:border-velo-accent/50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {view.kind === 'playlist' ? 'Download thumbnails only (selected tracks)' : 'Download thumbnail only'}
                </button>
              </div>
            ) : null}
          </article>
        )
      })}

      {hasPage ? (
        <p className="text-[11px] leading-relaxed text-velo-muted">
          Missing something? Press play on it, wait a few seconds, then scan again. VELO never uses your logins or
          bypasses DRM.
        </p>
      ) : null}
    </div>
  )
}
