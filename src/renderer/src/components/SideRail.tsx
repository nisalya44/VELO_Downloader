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
      className={`app-no-drag relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
        active ? 'bg-velo-card text-velo-text' : 'text-velo-muted hover:bg-velo-card/60 hover:text-velo-text'
      }`}
    >
      {active ? <span className="absolute top-2.5 -left-[7px] h-5 w-[3px] rounded-r-full bg-velo-accent" /> : null}
      {children}
      {badge > 0 ? (
        <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-velo-accent px-1 text-[10px] font-semibold text-velo-bg">
          {badge}
        </span>
      ) : null}
    </button>
  )
}

export function SideRail() {
  const items = useDownloadsStore((state) => state.items)
  const pending = useMemo(
    () => items.filter((item) => matchesFilter(item.status, 'active') || matchesFilter(item.status, 'queued')).length,
    [items]
  )

  return (
    <nav aria-label="Main navigation" className="flex w-14 shrink-0 flex-col items-center justify-between border-r border-velo-border bg-velo-bg py-3">
      <div className="flex flex-col items-center gap-1.5">
        <RailButton view="browser" label="Browser">
          <GlobeIcon />
        </RailButton>
        <RailButton view="downloads" label="Downloads (Ctrl+J)" badge={pending}>
          <DownloadIcon />
        </RailButton>
        <RailButton view="history" label="History">
          <ClockIcon />
        </RailButton>
        <RailButton view="settings" label="Settings">
          <SlidersIcon />
        </RailButton>
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <RailButton view="diagnostics" label="Diagnostics">
          <PulseIcon />
        </RailButton>
        <RailButton view="about" label="About VELO">
          <InfoIcon />
        </RailButton>
      </div>
    </nav>
  )
}