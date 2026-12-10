import { useMemo } from 'react'
import { matchesFilter } from '@shared/downloads'
import { formatSpeed } from '../lib/format'
import { useDownloadsStore } from '../stores/downloadsStore'
import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'
import { Notice } from './Notice'
import { DownloadIcon } from './ui/Icons'

/**
 * Persistent bottom bar. Notifications appear in the left cell, replacing the
 * ready/tab-count indicator. The bar is outside the native website page area.
 */
export function BottomBar() {
  const items = useDownloadsStore((state) => state.items)
  const tabCount = useTabsStore((state) => state.tabs.length)
  const notice = useUiStore((state) => state.notice)
  const detectionOpen = useUiStore((state) => state.detectionOpen)
  const toggleDetection = useUiStore((state) => state.toggleDetection)
  const setView = useUiStore((state) => state.setView)

  const { activeCount, totalSpeed } = useMemo(() => {
    const running = items.filter((item) => matchesFilter(item.status, 'active'))
    const speed = running.reduce((sum, item) => sum + (item.speedBytesPerSec ?? 0), 0)
    return { activeCount: running.length, totalSpeed: speed > 0 ? speed : null }
  }, [items])

  return (
    <footer className="grid h-12 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-4">
      <div className="flex min-w-0 items-center gap-2 text-xs text-velo-muted">
        {notice ? (
          <Notice />
        ) : (
          <>
            <span className="h-2 w-2 shrink-0 rounded-full bg-velo-success" />
            <span className="truncate">
              Ready &middot; {tabCount} {tabCount === 1 ? 'tab' : 'tabs'}
            </span>
          </>
        )}
      </div>

      <button
        type="button"
        aria-pressed={detectionOpen}
        title="Detect downloadable media on this page"
        onClick={toggleDetection}
        className="app-no-drag inline-flex h-9 items-center gap-2 rounded-full bg-gradient-to-r from-velo-accent to-[#b45cff] px-6 text-[13px] font-semibold text-white shadow-[0_8px_26px_-8px_var(--color-velo-accent)] transition-all duration-200 hover:-translate-y-px hover:brightness-110 active:translate-y-0 active:scale-[0.98] aria-pressed:ring-2 aria-pressed:ring-white/30"
      >
        <DownloadIcon size={16} />
        Download
      </button>

      <button
        type="button"
        title="Open downloads"
        onClick={() => setView('downloads')}
        className="app-no-drag justify-self-end text-xs text-velo-muted transition-colors hover:text-velo-text"
      >
        {activeCount} active &middot; {formatSpeed(totalSpeed)}
      </button>
    </footer>
  )
}