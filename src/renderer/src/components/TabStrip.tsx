import { useEffect, useRef } from 'react'
import { MAX_TABS } from '@shared/browser'
import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'
import { AlertIcon, CloseIcon, GlobeIcon, PlusIcon } from './ui/Icons'
import { IconButton } from './ui/primitives'
import { describeTab } from '../lib/tabPresentation'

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
  const atLimit = tabs.length >= MAX_TABS
  const ready = status === 'ready'

  useEffect(() => {
    const list = listRef.current
    if (!list || activeTabId === null) return
    const active = list.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`)
    if (!active) return
    const left = active.offsetLeft
    const right = left + active.offsetWidth
    if (left < list.scrollLeft) list.scrollLeft = left
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth
  }, [activeTabId, tabs.length])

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
              tabIndex={0}
              onClick={() => select(tab.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  select(tab.id)
                }
              }}
              className={`app-no-drag group flex h-8 w-44 min-w-[72px] shrink cursor-default items-center gap-2 rounded-lg border px-2.5 text-[12px] transition-colors ${
                active
                  ? 'border-velo-border bg-velo-card text-velo-text'
                  : 'border-transparent text-velo-muted hover:bg-velo-surface hover:text-velo-text'
              }`}
            >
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
                <GlobeIcon size={14} className="shrink-0" />
              )}
              <span className="min-w-0 flex-1 truncate">{tab.title}</span>
              <button
                type="button"
                title="Close tab"
                aria-label={`Close ${tab.title}`}
                onClick={(event) => {
                  event.stopPropagation()
                  window.velo.browser.closeTab(tab.id)
                }}
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-velo-muted transition-opacity hover:bg-velo-border hover:text-velo-text focus-visible:opacity-100 ${
                  active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                }`}
              >
                <CloseIcon size={12} />
              </button>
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