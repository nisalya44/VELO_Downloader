import { useEffect, useRef, useState } from 'react'
import { VeloMarkShapes } from '../VeloMark'

/**
 * The three-dots button at the top right of the title bar. While the VELO menu is open the dots
 * fold into the VELO logo (the mask, in an incognito window), and unfold again when it closes. The menu itself is drawn by the main
 * process in its own view (see AppMenuOverlay), because website views cover anything drawn here.
 */
export function AppMenuButton() {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => window.velo.appMenu.onStateChange(setOpen), [])

  const toggle = (): void => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return
    window.velo.appMenu.toggle({
      x: Math.max(0, rect.x),
      y: Math.max(0, rect.y),
      width: rect.width,
      height: rect.height
    })
  }

  return (
    <button
      ref={ref}
      type="button"
      title="Customize and control VELO"
      aria-label="Customize and control VELO"
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={toggle}
      className={`velo-menu-button app-no-drag ml-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velo-accent ${
        open ? 'bg-velo-card text-velo-text' : 'text-velo-muted hover:bg-velo-card hover:text-velo-text'
      }`}
      data-open={open}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <g className="velo-menu-logo">
          <VeloMarkShapes />
        </g>
        <circle className="velo-menu-dot velo-menu-dot-top" cx="10" cy="4" r="1.7" fill="currentColor" />
        <circle className="velo-menu-dot velo-menu-dot-mid" cx="10" cy="10" r="1.7" fill="currentColor" />
        <circle className="velo-menu-dot velo-menu-dot-bottom" cx="10" cy="16" r="1.7" fill="currentColor" />
      </svg>
    </button>
  )
}
