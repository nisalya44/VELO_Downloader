import { useEffect, type ReactNode } from 'react'
import { BottomBar } from './components/BottomBar'
import { DetectionDrawer } from './components/DetectionDrawer'
import { DiagnosticsPanel } from './components/DiagnosticsPanel'

import { PageSlot } from './components/PageSlot'
import { SideRail } from './components/SideRail'
import { TitleBar } from './components/TitleBar'
import { Toolbar } from './components/Toolbar'
import { useAccountBridge } from './hooks/useAccountBridge'
import { useBrowserBridge } from './hooks/useBrowserBridge'
import { useDownloadsBridge } from './hooks/useDownloadsBridge'
import { useScheduleBridge } from './hooks/useScheduleBridge'
import { AboutPage } from './pages/AboutPage'
import { DownloadsPage } from './pages/DownloadsPage'
import { HistoryPage } from './pages/HistoryPage'
import { SettingsPage } from './pages/SettingsPage'
import { useTabsStore } from './stores/tabsStore'
import { useUiStore, type AppView } from './stores/uiStore'

function renderPage(view: Exclude<AppView, 'browser'>): ReactNode {
  switch (view) {
    case 'downloads':
      return <DownloadsPage />
    case 'history':
      return <HistoryPage />
    case 'settings':
      return <SettingsPage />
    case 'about':
      return <AboutPage />
    case 'diagnostics':
      return (
        <div className="mx-auto max-w-2xl">
          <DiagnosticsPanel />
        </div>
      )
  }
}

/**
 * Ctrl+T new tab, Ctrl+W close tab, Ctrl+L address bar, Ctrl+J downloads, Ctrl+H history,
 * Ctrl+N new window, Ctrl+Shift+N new incognito window, Ctrl+Shift+Delete delete browsing data.
 * While VELO's UI has focus, commands are sent to the main process.
 * Website-focused shortcuts are handled separately by the main process.
 */
/** Pauses the decorative animations while the window is hidden or minimised. */
function useIdlePause(): void {
  useEffect(() => {
    const update = (): void => {
      document.documentElement.classList.toggle('velo-idle', document.hidden || !document.hasFocus())
    }
    update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('blur', update)
    window.addEventListener('focus', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('blur', update)
      window.removeEventListener('focus', update)
    }
  }, [])
}

function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Ctrl+Shift+Delete: delete browsing data (clearing lives on the History page).
      if (event.ctrlKey && event.shiftKey && !event.altKey && event.key === 'Delete') {
        event.preventDefault()
        useUiStore.getState().setView('history')
        return
      }
      // Ctrl+Shift+N: new incognito window.
      if (event.ctrlKey && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        window.velo.appMenu.run('new-incognito')
        return
      }
      if (!event.ctrlKey || event.altKey || event.shiftKey) return

      const key = event.key.toLowerCase()

      if (key === 't') {
        event.preventDefault()
        useUiStore.getState().setView('browser')
        window.velo.browser.newTab()
      } else if (key === 'w') {
        event.preventDefault()
        const activeTabId = useTabsStore.getState().activeTabId
        if (activeTabId !== null) {
          window.velo.browser.closeTab(activeTabId)
        }
      } else if (key === 'l') {
        event.preventDefault()
        const ui = useUiStore.getState()
        ui.setView('browser')
        ui.requestAddressFocus()
      } else if (key === 'j') {
        event.preventDefault()
        useUiStore.getState().setView('downloads')
      } else if (key === 'n') {
        event.preventDefault()
        window.velo.appMenu.run('new-window')
      } else if (key === 'h') {
        event.preventDefault()
        useUiStore.getState().setView('history')
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}

export default function App() {
  const view = useUiStore((state) => state.view)
  const isBrowser = view === 'browser'

  useBrowserBridge()
  useAccountBridge()
  useDownloadsBridge()
  useScheduleBridge()
  useShortcuts()
  useIdlePause()

  return (
    <div className="velo-frame flex h-full flex-col">
      <TitleBar />

      <div className="flex min-h-0 flex-1 gap-2 px-2">
        <SideRail />

        {/* The stage: one rounded panel holding the toolbar and the page, like a sheet laid on the frame. */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-velo-border bg-velo-surface shadow-[0_20px_60px_-20px_rgb(0_0_0/0.7)]">
          {isBrowser ? <Toolbar /> : null}

          {/* The page slot stays mounted (hidden) on other pages so its bounds are always reported. */}
          <div className={isBrowser ? 'flex min-h-0 flex-1' : 'hidden'}>
            <PageSlot />
            <DetectionDrawer />
          </div>

          {isBrowser ? null : (
            <section className="min-h-0 flex-1 overflow-y-auto bg-velo-surface">{renderPage(view)}</section>
          )}
        </div>
      </div>

      <BottomBar />
    </div>
  )
}
