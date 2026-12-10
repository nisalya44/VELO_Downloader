import { useEffect, useState } from 'react'
import { useBrowserBridge } from '../hooks/useBrowserBridge'
import { readDetectionPopoutMode } from '../lib/windowMode'
import { useUiStore } from '../stores/uiStore'
import { DetectionView } from './DetectionDrawer'
import { Notice } from './Notice'
import { VeloMark } from './VeloMark'
import type { DetectionMode } from '@shared/detection'

/**
 * The detection list in its own window. It follows the tabs and media of the VELO window it was
 * opened from. The native window buttons are drawn over the right edge (titleBarOverlay), so the
 * top bar leaves room for them; empty space in it drags the window.
 */
export function DetectionPopout({ initialMode }: { initialMode: DetectionMode }) {
  const [mode, setMode] = useState<DetectionMode>(initialMode)
  const notice = useUiStore((state) => state.notice)

  useBrowserBridge()

  // Asking for another list while this window is open changes only the address hash.
  useEffect(() => {
    const onHashChange = (): void => {
      const next = readDetectionPopoutMode()
      if (next !== null) setMode(next)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  return (
    <div className="flex h-full flex-col bg-velo-surface">
      <header className="velo-titlebar app-drag flex h-10 shrink-0 items-center gap-2.5 border-b border-velo-border bg-velo-bg pr-[140px] pl-3">
        <VeloMark size={16} />
        <span className="text-[13px] font-semibold tracking-[0.22em] text-velo-text">VELO</span>
      </header>

      <div className="min-h-0 flex-1">
        <DetectionView mode={mode} open fluid />
      </div>

      {notice ? (
        <footer className="flex min-h-9 shrink-0 items-center border-t border-velo-border bg-velo-bg px-4 py-2">
          <Notice />
        </footer>
      ) : null}
    </div>
  )
}
