import { useEffect, useRef, useState } from 'react'
import { MAX_TABS } from '@shared/browser'
import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'
import { AlertIcon, CloseIcon, GlobeIcon, MutedIcon, PlusIcon } from './ui/Icons'
import { IconButton } from './ui/primitives'
import {
  describeTab,
  resolvePendingFocus,
  rovingTabId,
  scrollOffsetToReveal,
  tabIdForKey,
  wheelScrollAmount,
  type PendingFocus
} from '../lib/tabPresentation'

function focusTab(list: HTMLDivElement | null, id: string): void {
  const elements = list?.querySelectorAll<HTMLElement>('[data-tab-id]')
  if (!elements) return

  for (const element of elements) {
    if (element.dataset.tabId === id) {
      element.focus()
      return
    }
  }
}

function TabFavicon({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false)

  if (url === null || failed) {
    return <GlobeIcon size={14} className="shrink-0" />
  }

  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      width={14}
      height={14}
      draggable={false}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-[14px] w-[14px] shrink-0 rounded-[3px] object-contain"
    />
  )
}

/**
 * Tab strip. It only displays the tabs owned by the main process and sends commands back;
 * the new state arrives as a snapshot through the browser bridge.
 */
export function TabStrip() {
  const tabs = useTabsStore((state) => state.tabs)
  const activeTabId = useTabsStore((state) => state.activeTabId)
  const status = useTabsStore((state) => state.status)
  const setView = useUiStore((state) => state.setView)
  const listRef = useRef<HTMLDivElement>(null)
  const pendingFocusRef = useRef<PendingFocus | null>(null)
  const atLimit = tabs.length >= MAX_TABS
  const ready = status === 'ready'
  const tabIds = tabs.map((tab) => tab.id)
  const tabStopId = rovingTabId(tabIds, activeTabId)

  useEffect(() => {
    const list = listRef.current
    if (!list || activeTabId === null) return
    const active = list.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`)
    if (!active) return
    const left = active.offsetLeft
    const nextScrollLeft = scrollOffsetToReveal(left, active.offsetWidth, list.scrollLeft, list.clientWidth)
    if (nextScrollLeft !== null) list.scrollLeft = nextScrollLeft
  }, [activeTabId, tabs.length])

  useEffect(() => {
    const list = listRef.current
    if (!list) return

    const handleWheel = (event: WheelEvent): void => {
      const amount = wheelScrollAmount(event, list.scrollWidth, list.clientWidth)
      if (amount !== 0) list.scrollLeft += amount
    }

    // Keep the listener local to the tab strip and passive: never cancel the page's
    // default wheel behavior or interfere with scrolling outside this element.
    list.addEventListener('wheel', handleWheel, { passive: true })
    return () => list.removeEventListener('wheel', handleWheel)
  }, [])

  useEffect(() => {
    const pending = pendingFocusRef.current
    if (pending === null) return

    const decision = resolvePendingFocus(pending, tabs.map((tab) => tab.id), activeTabId, Date.now())
    if (!decision.clear && decision.focusTabId === null) return

    if (decision.clear) pendingFocusRef.current = null
    if (decision.focusTabId === null) return

    const list = listRef.current
    if (!list) return

    // A deleted tab normally leaves focus on body. Do not pull focus back from another
    // control (such as the address bar) if the user moved elsewhere before the snapshot arrived.
    const activeElement = document.activeElement
    const focusStillBelongsToTabStrip =
      document.hasFocus() &&
      (activeElement === document.body || activeElement === document.documentElement || list.contains(activeElement))
    if (!focusStillBelongsToTabStrip) return

    focusTab(list, decision.focusTabId)
  }, [tabs, activeTabId])

  const select = (id: string): void => {
    window.velo.browser.activateTab(id)
    setView('browser')
  }

  const handleAdd = (): void => {
    window.velo.browser.newTab()
    setView('browser')
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <div ref={listRef} role="tablist" className="relative flex min-w-0 items-center gap-1 overflow-hidden">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId
          const description = describeTab(tab)
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              role="tab"
              aria-selected={active}
              aria-label={description.label}
              title={description.tooltip}
              tabIndex={tab.id === tabStopId ? 0 : -1}
              onAuxClick={(event) => {
                if (event.button !== 1) return
                event.preventDefault()
                window.velo.browser.closeTab(tab.id)
              }}
              onClick={() => select(tab.id)}
              onContextMenu={(event) => {
                event.preventDefault()
                window.velo.browser.showTabMenu(tab.id)
              }}
              onKeyDown={(event) => {
                // Ignore keys bubbling from the nested close button. Its native Enter/Space
                // activation must remain independent from tab activation.
                if (event.target !== event.currentTarget) return
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return

                if (
                  event.key === 'ArrowLeft' ||
                  event.key === 'ArrowRight' ||
                  event.key === 'Home' ||
                  event.key === 'End'
                ) {
                  event.preventDefault()
                  const targetId = tabIdForKey(tabIds, tab.id, event.key)
                  if (targetId !== null) {
                    select(targetId)
                    focusTab(listRef.current, targetId)
                  }
                  return
                }

                if (event.key === 'Delete') {
                  event.preventDefault()
                  pendingFocusRef.current = { closedTabId: tab.id, requestedAt: Date.now() }
                  window.velo.browser.closeTab(tab.id)
                  return
                }

                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  select(tab.id)
                }
              }}
              className={`app-no-drag group relative flex h-[30px] cursor-default items-center gap-2 overflow-hidden rounded-lg border pr-1.5 pl-3 text-[12px] transition-colors ${
                tab.pinned ? 'shrink-0 justify-center' : 'w-44 min-w-[72px] shrink'
              } ${
                active
                  ? 'border-velo-border bg-velo-card text-velo-text shadow-[0_4px_14px_-6px_rgb(0_0_0/0.6)]'
                  : 'border-transparent text-velo-muted hover:bg-velo-surface hover:text-velo-text'
              }`}
            >
              {/* The accent stripe marks the active tab. */}
              <span
                aria-hidden="true"
                className={`absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r-full bg-velo-accent transition-opacity ${
                  active ? 'opacity-100' : 'opacity-0'
                }`}
              />
              {description.indicator === 'crashed' ? (
                <AlertIcon size={14} className="shrink-0 text-velo-danger" />
              ) : description.indicator === 'loading' ? (
                <svg
                  width={14}
                  height={14}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={3}
                  strokeLinecap="round"
                  aria-hidden="true"
                  className="h-[14px] w-[14px] shrink-0 animate-spin motion-reduce:animate-none text-velo-accent"
                >
                  <circle cx="12" cy="12" r="9" strokeOpacity="0.25" />
                  <path d="M21 12a9 9 0 0 0-9-9" />
                </svg>
              ) : (
                <TabFavicon
                  key={tab.faviconUrl ?? 'no-favicon'}
                  url={tab.faviconUrl}
                />
              )}
              {tab.pinned ? null : <span className="min-w-0 flex-1 truncate">{tab.title}</span>}
              {tab.muted ? <MutedIcon size={12} className="shrink-0 text-velo-muted" /> : null}
              {tab.pinned ? null : <button
                type="button"
                title="Close tab"
                aria-label={`Close ${tab.title}`}
                tabIndex={-1}
                onClick={(event) => {
                  event.stopPropagation()
                  window.velo.browser.closeTab(tab.id)
                }}
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-velo-muted transition-opacity hover:bg-velo-border hover:text-velo-text focus-visible:opacity-100 ${
                  active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                }`}
              >
                <CloseIcon size={12} />
              </button>}
            </div>
          )
        })}
      </div>
      <IconButton
        label={atLimit ? `Tab limit reached (${MAX_TABS})` : 'New tab (Ctrl+T)'}
        onClick={handleAdd}
        disabled={atLimit || !ready}
      >
        <PlusIcon size={16} />
      </IconButton>
    </div>
  )
}