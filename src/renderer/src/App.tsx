import { useEffect, type ReactNode } from 'react'
import { BottomBar } from './components/BottomBar'
import { DetectionDrawer } from './components/DetectionDrawer'
import { DiagnosticsPanel } from './components/DiagnosticsPanel'
import { Notice } from './components/Notice'
import { PageSlot } from './components/PageSlot'
import { SideRail } from './components/SideRail'
import { TitleBar } from './components/TitleBar'
import { Toolbar } from './components/Toolbar'
import { InfoIcon } from './components/ui/Icons'
import { EmptyState, PageHeader } from './components/ui/primitives'
import { useTabsStore } from './stores/tabsStore'
import { useUiStore, type AppView } from './stores/uiStore'

/** Temporary page for views that are built in the next batch (B3). */
function PendingPage({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <PageHeader title={title} subtitle={subtitle} />
      <EmptyState
        icon={<InfoIcon size={22} />}
        title="Built in the next batch"
        body="This page is part of Batch B3. The navigation, stores and design system it uses are already in place."
      />
    </div>
  )
}

function renderPage(view: Exclude<AppView, 'browser'>): ReactNode {
  switch (view) {
    case 'downloads':
      return <PendingPage title="Downloads" subtitle="Queue, history and progress for every download." />
    case 'settings':
      return <PendingPage title="Settings" subtitle="Download folder, defaults and preferences." />
    case 'about':
      return <PendingPage title="About VELO" subtitle="Version, runtime and licence information." />
    case 'diagnostics':
      return (
        <div className="mx-auto max-w-2xl">
          <DiagnosticsPanel />
        </div>
      )
  }
}

/** Ctrl+T new tab, Ctrl+W close tab, Ctrl+L address bar, Ctrl+J downloads. */
function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.altKey || event.shiftKey) return
      const key = event.key.toLowerCase()
      const ui = useUiStore.getState()
      const tabs = useTabsStore.getState()

      if (key === 't') {
        event.preventDefault()
        if (tabs.addTab()) ui.setView('browser')
      } else if (key === 'w') {
        event.preventDefault()
        tabs.closeTab(tabs.activeTabId)
      } else if (key === 'l') {
        event.preventDefault()
        ui.setView('browser')
        requestAnimationFrame(() => document.getElementById('address-bar')?.focus())
      } else if (key === 'j') {
        event.preventDefault()
        ui.setView('downloads')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}

export default function App() {
  const view = useUiStore((state) => state.view)
  const isBrowser = view === 'browser'
  useShortcuts()

  return (
    <div className="flex h-full flex-col bg-velo-bg">
      <TitleBar />

      <div className="flex min-h-0 flex-1">
        <SideRail />

        <div className="flex min-w-0 flex-1 flex-col">
          {isBrowser ? <Toolbar /> : null}

          {/* The page slot stays mounted (hidden) on other pages so its bounds are always reported. */}
          <div className={isBrowser ? 'flex min-h-0 flex-1' : 'hidden'}>
            <PageSlot />
            <DetectionDrawer />
          </div>

          {isBrowser ? null : (
            <section className="min-h-0 flex-1 overflow-y-auto bg-velo-bg">{renderPage(view)}</section>
          )}
        </div>
      </div>

      <BottomBar />
      <Notice />
    </div>
  )
}