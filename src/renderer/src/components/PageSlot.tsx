import { useEffect, useRef } from 'react'

/**
 * The rectangle where website views will be drawn (Phase 3). Its on-screen bounds are
 * reported to the main process, which sizes the active website view to match.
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
    <main id="page-slot" ref={ref} className="relative flex min-w-0 flex-1 items-center justify-center bg-velo-bg">
      <div className="text-center">
        <div className="text-5xl font-semibold tracking-[0.3em] text-velo-text">VELO</div>
        <p className="mt-4 text-sm text-velo-muted">Foundation ready. The browser engine arrives in Phase 3.</p>
      </div>
    </main>
  )
}