import { useEffect, useRef } from 'react'
import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'
import { ArrowRightIcon, SearchIcon } from './ui/Icons'
import { Badge, PhaseBadge } from './ui/primitives'

const UPCOMING_FEATURES = [
  {
    label: 'Media detection',
    phase: 4,
    description: 'Identify supported media available on the pages you visit.'
  },
  {
    label: 'Download manager',
    phase: 5,
    description: 'Manage downloads and continue supported transfers.'
  }
] as const

/**
 * Website view bounds and the VELO landing page shown when a tab has not
 * navigated yet. The main process sizes the active WebContentsView to match.
 */
export function PageSlot() {
  const ref = useRef<HTMLDivElement>(null)
  const browserStatus = useTabsStore((state) => state.status)
  const requestAddressFocus = useUiStore((state) => state.requestAddressFocus)

  const statusTone =
    browserStatus === 'ready' ? 'success' : browserStatus === 'unavailable' ? 'danger' : 'neutral'

  const statusLabel =
    browserStatus === 'ready'
      ? 'Browser ready'
      : browserStatus === 'unavailable'
        ? 'Browser unavailable'
        : 'Connecting'

  useEffect(() => {
    const el = ref.current
    if (!el) return

    let frame = 0
    const report = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect()
        window.velo.setPageBounds({
          x: Math.max(0, Math.round(rect.x)),
          y: Math.max(0, Math.round(rect.y)),
          width: Math.max(0, Math.round(rect.width)),
          height: Math.max(0, Math.round(rect.height))
        })
      })
    }

    const observer = new ResizeObserver(report)
    observer.observe(el)
    window.addEventListener('resize', report)
    report()

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      cancelAnimationFrame(frame)
    }
  }, [])

  return (
    <main
      id="page-slot"
      ref={ref}
      aria-label="New tab"
      className="relative flex min-w-0 flex-1 items-center justify-center overflow-y-auto bg-velo-bg"
    >
      <div className="flex w-full max-w-2xl flex-col items-center px-8 py-12 text-center">
        <div className="flex items-center gap-4">
          <svg width="48" height="48" viewBox="0 0 20 20" aria-hidden="true">
            <rect width="20" height="20" rx="6" fill="var(--color-velo-accent)" />
            <path d="M8 6.2v7.6a.6.6 0 0 0 .92.5l6-3.8a.6.6 0 0 0 0-1l-6-3.8A.6.6 0 0 0 8 6.2z" fill="#0a0a0f" />
          </svg>

          <div className="text-left">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-semibold tracking-[0.2em] text-velo-text">VELO</h1>
              <Badge tone={statusTone}>{statusLabel}</Badge>
            </div>
            <p className="mt-1 text-sm text-velo-muted">
              A fresh page for wherever you're headed.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={requestAddressFocus}
          className="app-no-drag group mt-9 flex h-14 w-full max-w-xl items-center gap-3 rounded-xl border border-velo-border bg-velo-card px-4 text-sm text-velo-muted transition-colors hover:border-velo-accent hover:bg-velo-surface hover:text-velo-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velo-accent"
          aria-label="Search or enter a website. Focus the address bar."
        >
          <SearchIcon size={19} />
          <span className="min-w-0 flex-1 text-left">Search or enter a website</span>
          <kbd className="rounded-md border border-velo-border bg-velo-surface px-2 py-1 text-xs text-velo-muted">
            Ctrl L
          </kbd>
          <ArrowRightIcon size={17} className="transition-transform group-hover:translate-x-0.5" />
        </button>

        <p className="mt-3 text-xs text-velo-muted">
          You can also type directly into the address bar above.
        </p>

        <div className="mt-12 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
          {UPCOMING_FEATURES.map((item) => (
            <section
              key={item.label}
              className="rounded-xl border border-velo-border bg-velo-surface p-4 text-left"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-velo-text">{item.label}</h2>
                <PhaseBadge phase={item.phase} />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-velo-muted">
                {item.description}
              </p>
            </section>
          ))}
        </div>

        <p className="mt-9 text-xs text-velo-muted">
          Ctrl + L focuses the address bar · Ctrl + T opens a new tab
        </p>
      </div>
    </main>
  )
}