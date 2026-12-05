import { useEffect, useRef, useState } from 'react'
import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'
import { ArrowLeftIcon, ArrowRightIcon, DownloadIcon, FilmIcon, HomeIcon, ReloadIcon, SearchIcon } from './ui/Icons'
import { IconButton } from './ui/primitives'

/**
 * Remembers the latest handled request across Toolbar unmounts.
 * This allows a focus request received while another page is open to be handled
 * when the Toolbar mounts, without repeating old requests on ordinary remounts.
 */
let lastHandledAddressFocusRequest = 0

/**
 * Browser toolbar. Navigation remains disabled until the toolbar integration batch.
 * The address bar displays the real active-tab URL and responds to focus requests.
 */
export function Toolbar() {
  const activeTabId = useTabsStore((state) => state.activeTabId)
  const activeUrl = useTabsStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.url ?? '')
  const detectionOpen = useUiStore((state) => state.detectionOpen)
  const addressFocusRequest = useUiStore((state) => state.addressFocusRequest)
  const toggleDetection = useUiStore((state) => state.toggleDetection)
  const setView = useUiStore((state) => state.setView)
  const showNotice = useUiStore((state) => state.showNotice)
  const [draft, setDraft] = useState(activeUrl)
  const addressInputRef = useRef<HTMLInputElement>(null)

  // Handle new focus requests, including requests made while the Toolbar was unmounted.
  useEffect(() => {
    if (addressFocusRequest <= lastHandledAddressFocusRequest) return

    lastHandledAddressFocusRequest = addressFocusRequest
    addressInputRef.current?.focus()
  }, [addressFocusRequest])

  // Each tab has its own address; show it when the active tab changes.
  useEffect(() => {
    setDraft(activeUrl)
  }, [activeTabId, activeUrl])

  const submit = (): void => {
    if (draft.trim() === '') return
    showNotice('Browsing arrives in Phase 3 - nothing was loaded.')
  }

  return (
    <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-velo-border bg-velo-bg px-3">
      <IconButton label="Back (needs the Phase 3 browser)" disabled>
        <ArrowLeftIcon />
      </IconButton>
      <IconButton label="Forward (needs the Phase 3 browser)" disabled>
        <ArrowRightIcon />
      </IconButton>
      <IconButton label="Reload (needs the Phase 3 browser)" disabled>
        <ReloadIcon />
      </IconButton>
      <IconButton label="Home (needs the Phase 3 browser)" disabled>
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

      <IconButton label="Media detection" active={detectionOpen} onClick={toggleDetection}>
        <FilmIcon />
      </IconButton>
      <IconButton label="Downloads (Ctrl+J)" onClick={() => setView('downloads')}>
        <DownloadIcon />
      </IconButton>
    </div>
  )
}