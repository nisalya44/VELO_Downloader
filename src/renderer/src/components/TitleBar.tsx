import { AccountButton } from './AccountButton'
import { TabStrip } from './TabStrip'

/**
 * Custom title bar. The native Windows caption buttons are drawn over the right
 * edge by Electron (titleBarOverlay), hence the right padding. Empty space is the drag area;
 * every interactive child opts out with app-no-drag.
 */
export function TitleBar() {
  return (
    <header className="app-drag flex h-10 shrink-0 items-center border-b border-velo-border bg-velo-bg pr-[140px] pl-3">
      <div className="flex shrink-0 items-center gap-2.5 pr-4">
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <rect width="20" height="20" rx="6" fill="var(--color-velo-accent)" />
          <path d="M8 6.2v7.6a.6.6 0 0 0 .92.5l6-3.8a.6.6 0 0 0 0-1l-6-3.8A.6.6 0 0 0 8 6.2z" fill="#0a0a0f" />
        </svg>
        <span className="text-[13px] font-semibold tracking-[0.22em] text-velo-text">VELO</span>
      </div>
      <TabStrip />
      <div className="h-full min-w-4 flex-1" />
      <AccountButton />
    </header>
  )
}