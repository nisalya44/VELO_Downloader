import { useEffect, useRef } from 'react'
import { PhaseBadge } from './ui/primitives'

const PENDING = [
  { label: 'Browser', phase: 3 },
  { label: 'Detection', phase: 4 },
  { label: 'Downloads', phase: 5 }
] as const

/**
 * The rectangle where website views will be drawn (Phase 3). Its on-screen bounds are
 * reported to the main process, which sizes the active website view to match.
 * When the browser page is not shown, this element is hidden and reports zero bounds.
 */
export function PageSlot() {
  const ref = useRef<HTMLDivElement>(null)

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
    <main id="page-slot" ref={ref} className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-velo-bg">
      <div className="flex max-w-md flex-col items-center px-6 text-center">
        <svg width="56" height="56" viewBox="0 0 20 20" aria-hidden="true">
          <rect width="20" height="20" rx="6" fill="var(--color-velo-accent)" />
          <path d="M8 6.2v7.6a.6.6 0 0 0 .92.5l6-3.8a.6.6 0 0 0 0-1l-6-3.8A.6.6 0 0 0 8 6.2z" fill="#0a0a0f" />
        </svg>
        <h1 className="mt-6 text-3xl font-semibold tracking-[0.3em] text-velo-text">VELO</h1>
        <p className="mt-3 text-sm leading-relaxed text-velo-muted">
          The browser interface is ready. Web pages will appear here once the browser engine is added.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {PENDING.map((item) => (
            <div
              key={item.label}
              className="flex items-center gap-2 rounded-lg border border-velo-border bg-velo-surface px-3 py-1.5 text-xs text-velo-muted"
            >
              <span>{item.label}</span>
              <PhaseBadge phase={item.phase} />
            </div>
          ))}
        </div>
      </div>
    </main>
  )
}