import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ImageItemView, ImageScanView } from '@shared/images'
import { formatBytes } from '../lib/format'
import { useUiStore } from '../stores/uiStore'
import { CheckIcon, DownloadIcon, ImageIcon } from './ui/Icons'
import { fieldClass } from './ui/primitives'
import { CheckMark } from './ui/CheckOption'
import { AdSection } from './AdSection'
import { announceAds, splitAds } from '../lib/ads'

interface ImageDetectionPanelProps {
  open: boolean
  tab: { id: string; url: string; title: string; hasPage: boolean; loading: boolean } | null
  onCountChange: (count: number) => void
}

type SizeFilter = 'all' | '200' | '500' | '1000'
type Preset = 'best' | 'jpg' | 'png' | 's1280' | 's640'

const SIZE_FILTERS: ReadonlyArray<{ id: SizeFilter; label: string; minEdge: number }> = [
  { id: 'all', label: 'All sizes', minEdge: 0 },
  { id: '200', label: 'At least 200 px', minEdge: 200 },
  { id: '500', label: 'At least 500 px', minEdge: 500 },
  { id: '1000', label: 'At least 1000 px', minEdge: 1000 }
]

const PRESETS: ReadonlyArray<{ id: Preset; label: string; optionId: string }> = [
  { id: 'best', label: 'Best quality (original)', optionId: 'i-0' },
  { id: 'jpg', label: 'Convert all to JPG', optionId: 'i-jpg' },
  { id: 'png', label: 'Convert all to PNG', optionId: 'i-png' },
  { id: 's1280', label: 'JPG, 1280 px wide', optionId: 'i-s1280' },
  { id: 's640', label: 'JPG, 640 px wide', optionId: 'i-s640' }
]

const ACTION_BUTTON =
  'app-no-drag inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-3 text-xs font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50'
const BULK_BUTTON =
  'app-no-drag rounded-md border border-velo-border px-2.5 py-1 text-[11px] font-medium text-velo-text transition-colors hover:border-velo-accent/60 hover:bg-velo-accent/10 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-velo-border disabled:hover:bg-transparent'

function errorText(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback
  const cleaned = error.message.replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '').trim()
  return cleaned === '' ? fallback : cleaned
}

function describe(image: ImageItemView): string {
  const size =
    image.width !== null && image.height !== null ? `${image.width} × ${image.height}` : image.width !== null ? `${image.width} px wide` : null
  return [size, image.format, image.sizeBytes !== null ? formatBytes(image.sizeBytes) : null]
    .filter((part): part is string => part !== null)
    .join(' · ')
}

/**
 * Lists every picture the current page shows or links and downloads the chosen ones in the chosen
 * quality. It scans when the panel is opened and again when the page changes. Picture addresses
 * stay in the main process.
 */
export function ImageDetectionPanel({ open, tab, onCountChange }: ImageDetectionPanelProps) {
  const showNotice = useUiStore((state) => state.showNotice)
  const [scan, setScan] = useState<ImageScanView | null>(null)
  /** The quality picked per picture. Missing means the best one. */
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set())
  const [filter, setFilter] = useState<SizeFilter>('all')
  const [preset, setPreset] = useState<Preset>('best')
  const [scanning, setScanning] = useState(false)
  const [adding, setAdding] = useState(false)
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
    setScan(null)
    setChoices({})
    setSelected(new Set())
    setAdded(new Set())
    setError(null)
    setScanning(false)
  }, [])

  const runScan = useCallback(async (): Promise<void> => {
    if (tabId === null) return
    reset()
    const request = latestScan.current
    setScanning(true)
    try {
      const result = await window.velo.images.scanTab(tabId)
      if (request !== latestScan.current) return
      setScan(result)
      announceAds(splitAds(result.images).ads.length, 'picture')
    } catch (caught) {
      if (request === latestScan.current) setError(errorText(caught, 'This page could not be checked.'))
    } finally {
      if (request === latestScan.current) setScanning(false)
    }
  }, [tabId, reset])

  useEffect(() => {
    // A different page means different pictures: drop the old list.
    if (scannedPage.current !== null && scannedPage.current !== pageKey) {
      scannedPage.current = null
      reset()
    }
    if (!open || pageKey === null || loading || scannedPage.current === pageKey) return
    scannedPage.current = pageKey
    void runScan()
  }, [open, pageKey, loading, runScan, reset])

  const minEdge = SIZE_FILTERS.find((entry) => entry.id === filter)?.minEdge ?? 0
  const { content, ads } = useMemo(() => splitAds(scan?.images ?? []), [scan])
  const visible = useMemo(
    () =>
      content.filter((image) => {
        if (minEdge === 0) return true
        const longest = Math.max(image.width ?? 0, image.height ?? 0)
        // A picture whose size is not known is kept: hiding it could hide the one that is wanted.
        return longest === 0 || longest >= minEdge
      }),
    [content, minEdge]
  )

  useEffect(() => {
    onCountChange(content.length)
  }, [content, onCountChange])

  const optionFor = (image: ImageItemView): string => {
    const picked = choices[image.id]
    return picked !== undefined && image.options.some((option) => option.id === picked) ? picked : (image.options[0]?.id ?? 'i-0')
  }

  const applyPreset = (next: Preset): void => {
    setPreset(next)
    const optionId = PRESETS.find((entry) => entry.id === next)?.optionId ?? 'i-0'
    const updated: Record<string, string> = {}
    for (const image of scan?.images ?? []) {
      // A picture without that choice (already smaller than the limit, or no FFmpeg) keeps its best quality.
      updated[image.id] = image.options.some((option) => option.id === optionId) ? optionId : (image.options[0]?.id ?? 'i-0')
    }
    setChoices(updated)
  }

  const toggle = (id: string): void =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const queue = async (images: readonly ImageItemView[]): Promise<void> => {
    if (scan === null || adding || images.length === 0) return
    setAdding(true)
    setError(null)
    try {
      const items = await window.velo.images.addImages({
        scanId: scan.scanId,
        picks: images.map((image) => ({ imageId: image.id, optionId: optionFor(image) }))
      })
      setAdded((current) => {
        const next = new Set(current)
        for (const image of images) next.add(image.id)
        return next
      })
      setSelected((current) => {
        const next = new Set(current)
        for (const image of images) next.delete(image.id)
        return next
      })
      showNotice(
        items.length === 1
          ? `Added ${items[0]?.fileName ?? 'the picture'} to the download queue.`
          : `Added ${items.length} pictures to the download queue.`
      )
    } catch (caught) {
      setError(errorText(caught, 'These pictures could not be queued.'))
    } finally {
      setAdding(false)
    }
  }

  // "Select all" leaves ads alone, but an ad ticked by hand is downloaded with the rest.
  const chosenAds = ads.filter((image) => selected.has(image.id))
  const chosenContent = visible.filter((image) => selected.has(image.id))
  const chosen = [...chosenContent, ...chosenAds]
  const allVisibleChosen = visible.length > 0 && visible.every((image) => selected.has(image.id))
  const converting = (scan?.images ?? []).some((image) => image.options.some((option) => option.id === 'i-jpg'))

  const card = (image: ImageItemView) => {
    const done = added.has(image.id)
    const ticked = selected.has(image.id)
    return (
      <article
        key={image.id}
        className={`rounded-lg border bg-velo-card px-3 py-2.5 ${ticked ? 'border-velo-accent/60' : 'border-velo-border'}`}
      >
        <div className="flex items-start gap-3">
          <label className="app-no-drag relative flex shrink-0 cursor-pointer items-center pt-1 has-[:focus-visible]:rounded has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-velo-accent-hover">
            <input
              type="checkbox"
              className="sr-only"
              aria-label={`Select ${image.name}`}
              checked={ticked}
              disabled={adding}
              onChange={() => toggle(image.id)}
            />
            <CheckMark checked={ticked} />
          </label>
          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-velo-border bg-velo-surface text-velo-muted">
            {image.previewUrl !== null ? (
              <img src={image.previewUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <ImageIcon size={22} />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[13px] font-semibold text-velo-text" title={image.name}>
              {image.name}
            </h3>
            <p className="mt-0.5 truncate text-[11px] text-velo-muted">{describe(image) || 'Size not known yet'}</p>
          </div>
        </div>
        <div className="mt-2 flex flex-col gap-2">
          <select
            aria-label={`Quality for ${image.name}`}
            value={optionFor(image)}
            disabled={done || adding}
            onChange={(event) => setChoices((current) => ({ ...current, [image.id]: event.target.value }))}
            className={`${fieldClass} w-full`}
          >
            {image.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
                {option.detail ? ` - ${option.detail}` : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={done || adding}
            onClick={() => void queue([image])}
            className={`${ACTION_BUTTON} w-full`}
          >
            {done ? <CheckIcon size={14} /> : <DownloadIcon size={14} />}
            {done ? 'Added' : 'Download'}
          </button>
        </div>
      </article>
    )
  }

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
      <p className="truncate text-xs text-velo-muted">
        Current tab: <span className="text-velo-text">{tab?.title ?? 'No active tab'}</span>
      </p>

      <button type="button" disabled={!hasPage || scanning} onClick={() => void runScan()} className={ACTION_BUTTON}>
        {scanning ? 'Looking for pictures...' : 'Scan this page again'}
      </button>

      {error !== null ? (
        <p role="alert" className="text-[11px] leading-relaxed text-velo-danger">
          {error}
        </p>
      ) : null}

      {!hasPage ? <p className="text-[11px] leading-relaxed text-velo-muted">Open a website to find its pictures.</p> : null}

      {scan !== null && scan.images.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-velo-border bg-velo-card px-3 py-2.5">
          <div className="flex flex-col gap-2">
            <select
              aria-label="Show pictures of at least this size"
              value={filter}
              disabled={adding}
              onChange={(event) => setFilter(event.target.value as SizeFilter)}
              className={`${fieldClass} w-full`}
            >
              {SIZE_FILTERS.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Quality for all pictures"
              value={preset}
              disabled={adding}
              onChange={(event) => applyPreset(event.target.value as Preset)}
              className={`${fieldClass} w-full`}
            >
              {PRESETS.filter((entry) => converting || entry.id === 'best').map((entry) => (
                <option key={entry.id} value={entry.id}>
                  Quality: {entry.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <p aria-live="polite" className="text-[11px] font-semibold text-velo-muted">
              {chosen.length} of {visible.length + chosenAds.length} selected
            </p>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={adding || allVisibleChosen}
                onClick={() => setSelected(new Set([...chosenAds, ...visible].map((image) => image.id)))}
                className={BULK_BUTTON}
              >
                Select all
              </button>
              <button type="button" disabled={adding || chosen.length === 0} onClick={() => setSelected(new Set())} className={BULK_BUTTON}>
                Deselect all
              </button>
            </div>
          </div>
          <button type="button" disabled={adding || chosen.length === 0} onClick={() => void queue(chosen)} className={`${ACTION_BUTTON} w-full`}>
            <DownloadIcon size={14} />
            {adding ? 'Adding...' : chosen.length === 0 ? 'Tick pictures to download' : `Download ${chosen.length} selected`}
          </button>
        </div>
      ) : null}

      {visible.map(card)}

      <AdSection count={ads.length}>
        {ads.map(card)}
      </AdSection>

      {scan !== null && scan.images.length === 0 && !scanning ? (
        <div className="rounded-xl border border-velo-border bg-velo-card px-5 py-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-velo-border bg-velo-surface text-velo-muted">
            <ImageIcon size={22} />
          </div>
          <h3 className="mt-4 text-sm font-semibold text-velo-text">No pictures found</h3>
          <p className="mt-2 text-xs leading-relaxed text-velo-muted">
            This page has no pictures VELO can download. Scroll down so lazy pictures load, then scan again.
          </p>
        </div>
      ) : null}

      {content.length > 0 && visible.length === 0 ? (
        <p className="text-[11px] leading-relaxed text-velo-muted">No pictures match this size. Choose “All sizes” to see them.</p>
      ) : null}

      {scan?.truncated ? (
        <p className="text-[11px] leading-relaxed text-velo-muted">This page has more pictures than are listed. Only the first ones are shown.</p>
      ) : null}

      {hasPage ? (
        <p className="text-[11px] leading-relaxed text-velo-muted">
          Missing something? Scroll the page so its pictures load, then scan again. Pictures are fetched the way the page itself
          fetches them.
        </p>
      ) : null}
    </div>
  )
}
