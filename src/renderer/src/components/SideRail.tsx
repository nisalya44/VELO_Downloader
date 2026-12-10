import { useMemo, type ReactNode } from 'react'
import { matchesFilter } from '@shared/downloads'
import { useDownloadsStore } from '../stores/downloadsStore'
import { useUiStore, type AppView } from '../stores/uiStore'
import { ClockIcon, DownloadIcon, GlobeIcon, InfoIcon, PulseIcon, SlidersIcon } from './ui/Icons'

interface RailButtonProps {
  view: AppView
  label: string
  badge?: number
  children: ReactNode
}

function RailButton({ view, label, badge = 0, children }: RailButtonProps) {
  const current = useUiStore((state) => state.view)
  const setView = useUiStore((state) => state.setView)
  const active = current === view

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      onClick={() => setView(view)}
      className={`app-no-drag relative flex h-9 w-9 items-center justify-center rounded-xl transition-all duration-200 ${
        active
          ? 'bg-velo-accent text-white shadow-[0_6px_18px_-6px_var(--color-velo-accent)]'
          : 'text-velo-muted hover:bg-velo-card hover:text-velo-text'
      }`}
    >
      {children}
      {badge > 0 ? (
        <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-velo-accent px-1 text-[10px] font-semibold text-white ring-2 ring-velo-bg">
          {badge}
        </span>
      ) : null}
    </button>
  )
}

/** Floating navigation rail on the left edge of the frame. */
export function SideRail() {
  const items = useDownloadsStore((state) => state.items)
  const pending = useMemo(
    () => items.filter((item) => matchesFilter(item.status, 'active') || matchesFilter(item.status, 'queued')).length,
    [items]
  )

  return (
    <nav
      aria-label="Main navigation"
      className="flex w-12 shrink-0 flex-col items-center justify-between rounded-2xl border border-velo-border bg-velo-surface/70 py-2.5"
    >
      <div className="flex flex-col items-center gap-2">
        <RailButton view="browser" label="Browser">
          <GlobeIcon size={18} />
        </RailButton>
        <span className="my-0.5 h-px w-5 bg-velo-border" />
        <RailButton view="downloads" label="Downloads (Ctrl+J)" badge={pending}>
          <DownloadIcon size={18} />
        </RailButton>
        <RailButton view="history" label="History">
          <ClockIcon size={18} />
        </RailButton>
        <RailButton view="settings" label="Settings">
          <SlidersIcon size={18} />
        </RailButton>
      </div>
      <div className="flex flex-col items-center gap-2">
        <RailButton view="diagnostics" label="Diagnostics">
          <PulseIcon size={18} />
        </RailButton>
        <RailButton view="about" label="About VELO">
          <InfoIcon size={18} />
        </RailButton>
      </div>
    </nav>
  )
}
