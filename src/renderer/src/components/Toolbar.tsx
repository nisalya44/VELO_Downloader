import { useEffect, useRef, useState } from 'react'
import { useTabsStore } from '../stores/tabsStore'
import { useSettingsStore } from '../stores/settingsStore'
import { useUiStore } from '../stores/uiStore'
import { ArrowLeftIcon, ArrowRightIcon, DownloadIcon, FilmIcon, HomeIcon, ImageIcon, MusicIcon, ReloadIcon, SearchIcon, StopIcon } from './ui/Icons'
import { IconButton } from './ui/primitives'

/**
 * Remembers the latest handled request across Toolbar unmounts.
 * This allows a focus request received while another page is open to be handled
 * when the Toolbar mounts, without repeating old requests on ordinary remounts.
 */
let lastHandledAddressFocusRequest = 0

/**
 * Browser toolbar. Navigation commands are sent to the main-process browser engine.
 * Address-bar input is forwarded to the existing main-process navigation policy.
 */
export function Toolbar() {
  const activeTabId = useTabsStore((state) => state.activeTabId)
  const activeUrl = useTabsStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.url ?? '')
  const hasPage = useTabsStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.hasPage ?? false)
  const canGoBack = useTabsStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.canGoBack ?? false)
  const canGoForward = useTabsStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.canGoForward ?? false)
  const loading = useTabsStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.loading ?? false)
  const crashed = useTabsStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.crashed ?? false)
  const homePage = useSettingsStore((state) => state.homePage)
  const detectionOpen = useUiStore((state) => state.detectionOpen)
  const detectionMode = useUiStore((state) => state.detectionMode)
  const toggleAudioDetection = useUiStore((state) => state.toggleAudioDetection)
  const toggleImageDetection = useUiStore((state) => state.toggleImageDetection)
  const addressFocusRequest = useUiStore((state) => state.addressFocusRequest)
  const toggleDetection = useUiStore((state) => state.toggleDetection)
  const setView = useUiStore((state) => state.setView)
  const [draft, setDraft] = useState(activeUrl)
  const addressInputRef = useRef<HTMLInputElement>(null)

  // Handle new focus requests, including requests made while the Toolbar was unmounted.
  useEffect(() => {
    if (addressFocusRequest <= lastHandledAddressFocusRequest) return

    lastHandledAddressFocusRequest = addressFocusRequest
    addressInputRef.current?.focus()
    addressInputRef.current?.select()
  }, [addressFocusRequest])

  // Each tab has its own address; show it when the active tab changes.
  useEffect(() => {
    setDraft(activeUrl)
  }, [activeTabId, activeUrl])

  const submit = (): void => {
    const input = draft.trim()
    if (input === '') return

    window.velo.browser.navigate(input)
    setView('browser')
  }

  return (
    <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-velo-border bg-velo-bg px-3">
      <IconButton label="Back" onClick={() => window.velo.browser.goBack()} disabled={!hasPage || !canGoBack}>
        <ArrowLeftIcon />
      </IconButton>
      <IconButton label="Forward" onClick={() => window.velo.browser.goForward()} disabled={!hasPage || !canGoForward}>
        <ArrowRightIcon />
      </IconButton>
      <IconButton
        label={crashed ? 'Reload crashed page' : 'Reload'}
        onClick={() => window.velo.browser.reload()}
        disabled={!hasPage || loading}
      >
        <ReloadIcon />
      </IconButton>
      <IconButton label="Stop loading" onClick={() => window.velo.browser.stop()} disabled={!hasPage || !loading}>
        <StopIcon />
      </IconButton>
      <IconButton
        label="Home"
        onClick={() => {
          window.velo.browser.navigate(homePage)
          setView('browser')
        }}
        disabled={activeTabId === null}
      >
        <HomeIcon />
      </IconButton>

      <label className="mx-2 flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-velo-border bg-velo-card px-3 text-velo-muted transition-colors focus-within:border-velo-accent focus-within:text-velo-text">
        <SearchIcon size={16} className="shrink-0" />
        <input
          ref={addressInputRef}
          id="address-bar"
          type="text"
          value={draft}
          spellCheck={false}
          autoComplete="off"
          placeholder="Search or enter address"
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit()
            if (event.key === 'Escape') {
              setDraft(activeUrl)
              event.currentTarget.blur()
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-sm text-velo-text outline-none select-text placeholder:text-velo-muted"
        />
      </label>

      <IconButton label="Media detection" active={detectionOpen && detectionMode === 'video'} onClick={toggleDetection}>
        <FilmIcon />
      </IconButton>
      <IconButton label="Audio detection" active={detectionOpen && detectionMode === 'audio'} onClick={toggleAudioDetection}>
        <MusicIcon />
      </IconButton>
      <IconButton label="Image detection" active={detectionOpen && detectionMode === 'image'} onClick={toggleImageDetection}>
        <ImageIcon />
      </IconButton>
      <IconButton label="Downloads (Ctrl+J)" onClick={() => setView('downloads')}>
        <DownloadIcon />
      </IconButton>
    </div>
  )
}