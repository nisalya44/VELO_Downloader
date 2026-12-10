import { useEffect, useRef, useState } from 'react'
import { SPEED_DIAL_LIMIT, iconCandidates, monogram, nameFromHost, parseSiteUrl, type SpeedDialSite } from '../lib/speedDial'
import { useSpeedDialStore } from '../stores/speedDialStore'
import { CloseIcon, PlusIcon } from './ui/Icons'

/** The site's own logo, trying each candidate in turn, then a monogram. */
function SiteIcon({ site }: { site: SpeedDialSite }) {
  const candidates = iconCandidates(site)
  const [index, setIndex] = useState(0)
  useEffect(() => setIndex(0), [site.icon, site.url])

  const src = candidates[index]
  if (src === undefined) {
    return (
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-velo-accent/25 text-[13px] font-bold text-white ring-1 ring-white/15">
        {monogram(site.name)}
      </span>
    )
  }
  return (
    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/[0.08] ring-1 ring-white/10">
      <img
        src={src}
        alt=""
        draggable={false}
        referrerPolicy="no-referrer"
        decoding="async"
        // Some sites answer with a 1×1 placeholder instead of an error; treat that as missing.
        onLoad={(event) => {
          if (event.currentTarget.naturalWidth < 8) setIndex((i) => i + 1)
        }}
        onError={() => setIndex((i) => i + 1)}
        className="h-7 w-7 rounded-md object-contain"
      />
    </span>
  )
}

function AddSiteDialog({ onClose }: { onClose: () => void }) {
  const add = useSpeedDialStore((state) => state.add)
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const urlRef = useRef<HTMLInputElement>(null)

  useEffect(() => urlRef.current?.focus(), [])

  const submit = (): void => {
    const parsed = parseSiteUrl(url)
    if (!parsed.ok) {
      setError(parsed.reason)
      return
    }
    const result = add(name.trim().slice(0, 40) || nameFromHost(parsed.host), parsed.url)
    if (!result.ok) {
      setError(result.reason)
      return
    }
    onClose()
  }

  const field =
    'h-10 w-full rounded-xl border border-white/10 bg-black/30 px-3.5 text-sm text-white outline-none select-text placeholder:text-white/40 focus:border-velo-accent'

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-6 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-site-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose()
          if (event.key === 'Enter') submit()
        }}
        className="velo-glass w-full max-w-sm rounded-2xl bg-[#141230]/80 p-5 shadow-[0_30px_80px_-20px_rgb(0_0_0/0.9)]"
      >
        <h2 id="add-site-title" className="text-base font-semibold text-white">
          Add a site
        </h2>
        <label className="mt-4 block text-xs text-white/60">
          Address
          <input
            ref={urlRef}
            value={url}
            spellCheck={false}
            autoComplete="off"
            placeholder="youtube.com"
            onChange={(event) => {
              setUrl(event.target.value)
              setError(null)
            }}
            className={`${field} mt-1.5`}
          />
        </label>
        <label className="mt-3 block text-xs text-white/60">
          Name <span className="text-white/35">(optional)</span>
          <input
            value={name}
            maxLength={40}
            placeholder="Taken from the address if left empty"
            onChange={(event) => setName(event.target.value)}
            className={`${field} mt-1.5`}
          />
        </label>
        {error ? <p className="mt-3 text-xs text-velo-danger">{error}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-lg px-4 text-sm text-white/70 hover:bg-white/10 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            className="h-9 rounded-lg bg-velo-accent px-4 text-sm font-semibold text-white transition hover:brightness-110"
          >
            Add site
          </button>
        </div>
      </div>
    </div>
  )
}

interface SpeedDialProps {
  ready: boolean
  onOpen: (url: string) => void
}

/** Up to eight sites the user picks. Click to open, × to remove (with undo), + to add. */
export function SpeedDial({ ready, onOpen }: SpeedDialProps) {
  const sites = useSpeedDialStore((state) => state.sites)
  const remove = useSpeedDialStore((state) => state.remove)
  const restore = useSpeedDialStore((state) => state.restore)
  const resetToDefaults = useSpeedDialStore((state) => state.resetToDefaults)
  const [adding, setAdding] = useState(false)
  const [undo, setUndo] = useState<{ site: SpeedDialSite; index: number } | null>(null)

  // The undo offer fades after a few seconds.
  useEffect(() => {
    if (undo === null) return
    const timer = window.setTimeout(() => setUndo(null), 6000)
    return () => window.clearTimeout(timer)
  }, [undo])

  const full = sites.length >= SPEED_DIAL_LIMIT

  return (
    <>
      <div className="mt-12 grid w-full max-w-[600px] grid-cols-4 gap-x-4 gap-y-5">
        {sites.map((site, index) => (
          <div key={site.id} className="group relative flex flex-col items-center gap-2">
            <button
              type="button"
              disabled={!ready}
              onClick={() => onOpen(site.url)}
              title={site.url}
              className="app-no-drag velo-glass velo-glass-hover flex h-[78px] w-full items-center justify-center rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velo-accent disabled:opacity-50"
            >
              <SiteIcon site={site} />
            </button>
            <button
              type="button"
              title={`Remove ${site.name}`}
              aria-label={`Remove ${site.name}`}
              onClick={() => {
                const removed = remove(site.id)
                if (removed) setUndo({ site: removed, index })
              }}
              className="app-no-drag absolute -top-2 -right-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#1d1b36] text-white/70 opacity-0 ring-1 ring-white/15 transition-all group-hover:opacity-100 hover:bg-velo-danger hover:text-white focus-visible:opacity-100"
            >
              <CloseIcon size={12} />
            </button>
            <span className="max-w-full truncate px-1 text-xs font-medium text-white/80 drop-shadow">{site.name}</span>
          </div>
        ))}

        {full ? null : (
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => setAdding(true)}
              title={`Add a site (${sites.length} of ${SPEED_DIAL_LIMIT})`}
              className="app-no-drag velo-glass velo-glass-hover flex h-[78px] w-full items-center justify-center rounded-2xl border-dashed text-white/70 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velo-accent"
            >
              <PlusIcon size={22} />
            </button>
            <span className="text-xs font-medium text-white/70 drop-shadow">Add a site</span>
          </div>
        )}
      </div>

      <div className="mt-3 h-6 text-xs text-white/60">
        {undo ? (
          <span>
            Removed {undo.site.name} ·{' '}
            <button
              type="button"
              onClick={() => {
                restore(undo.site, undo.index)
                setUndo(null)
              }}
              className="app-no-drag font-semibold text-velo-accent-hover hover:underline"
            >
              Undo
            </button>
          </span>
        ) : sites.length === 0 ? (
          <button type="button" onClick={resetToDefaults} className="app-no-drag hover:text-white hover:underline">
            Restore the default sites
          </button>
        ) : full ? (
          <span>Speed dial full ({SPEED_DIAL_LIMIT} of {SPEED_DIAL_LIMIT}). Remove a site to add another.</span>
        ) : null}
      </div>

      {adding ? <AddSiteDialog onClose={() => setAdding(false)} /> : null}
    </>
  )
}
