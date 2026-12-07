/**
 * Pure helpers for the tab strip. Nothing here touches React, the DOM or Electron, so every
 * rule can be unit-tested directly. The main process still owns all tab state: these helpers
 * only decide how mirrored state is presented and where keyboard focus should go.
 */
import type { TabState } from '@shared/browser'

// ------------------------------------------------------------------ what a tab shows

export type TabIndicator = 'crashed' | 'loading' | 'idle'

export interface TabDescription {
  /** Which icon the tab shows. A crash takes priority over loading. */
  indicator: TabIndicator
  /** Hover text: the title, then the address on a second line when there is one. */
  tooltip: string
  /** Accessible name: the title plus any state. */
  label: string
}

const TOOLTIP_URL_MAX = 200

export function describeTab(tab: Pick<TabState, 'title' | 'url' | 'loading' | 'crashed'>): TabDescription {
  const title = tab.title.trim() === '' ? 'New Tab' : tab.title.trim()
  const indicator: TabIndicator = tab.crashed ? 'crashed' : tab.loading ? 'loading' : 'idle'

  const url = tab.url.trim()
  const shownUrl = url.length > TOOLTIP_URL_MAX ? `${url.slice(0, TOOLTIP_URL_MAX)}...` : url
  const tooltip = shownUrl === '' ? title : `${title}\n${shownUrl}`

  const label =
    indicator === 'crashed' ? `${title} (page crashed)` : indicator === 'loading' ? `${title} (loading)` : title
  return { indicator, tooltip, label }
}

// ------------------------------------------------------------------ keyboard model

/** The one tab that is a Tab-key stop: the active tab, or the first tab if none is active. */
export function rovingTabId(ids: readonly string[], activeTabId: string | null): string | null {
  if (ids.length === 0) return null
  if (activeTabId !== null && ids.includes(activeTabId)) return activeTabId
  return ids[0]
}

/**
 * Which tab an arrow, Home or End key moves to. Never wraps around. Returns null when the key
 * is not a navigation key, there are no tabs, or the focus is already where the key would lead.
 */
export function tabIdForKey(ids: readonly string[], currentId: string | null, key: string): string | null {
  if (ids.length === 0) return null
  const last = ids.length - 1
  const index = currentId === null ? -1 : ids.indexOf(currentId)

  let target: number
  switch (key) {
    case 'Home':
      target = 0
      break
    case 'End':
      target = last
      break
    case 'ArrowRight':
      target = index === -1 ? 0 : Math.min(index + 1, last)
      break
    case 'ArrowLeft':
      target = index === -1 ? last : Math.max(index - 1, 0)
      break
    default:
      return null
  }
  return target === index ? null : ids[target]
}

// ------------------------------------------------------------------ focus after closing

/** A close requested from the keyboard that is still waiting for the main process's answer. */
export interface PendingFocus {
  closedTabId: string
  requestedAt: number
}

export interface FocusDecision {
  /** Move keyboard focus to this tab now, or null to do nothing yet. */
  focusTabId: string | null
  /** The pending request is finished (or too old) and should be forgotten. */
  clear: boolean
}

/** A close request that never produces a state change is dropped after this long. */
export const PENDING_FOCUS_TTL_MS = 2000

/**
 * After Delete closes a tab, keyboard focus must land on the tab that is active in the NEXT
 * snapshot from the main process. That is also correct when the closed tab was the last one and
 * the main process created a fresh replacement, because the answer is whatever is active then.
 */
export function resolvePendingFocus(
  pending: PendingFocus | null,
  tabIds: readonly string[],
  activeTabId: string | null,
  now: number
): FocusDecision {
  if (pending === null) return { focusTabId: null, clear: false }
  if (now - pending.requestedAt > PENDING_FOCUS_TTL_MS) return { focusTabId: null, clear: true }
  if (tabIds.includes(pending.closedTabId)) return { focusTabId: null, clear: false }
  if (activeTabId !== null && tabIds.includes(activeTabId)) return { focusTabId: activeTabId, clear: true }
  return { focusTabId: null, clear: false }
}

// ------------------------------------------------------------------ scrolling

/**
 * The scrollLeft that makes a tab fully visible, or null when it already is. A tab wider than
 * the visible strip is aligned to the left edge.
 */
export function scrollOffsetToReveal(
  itemLeft: number,
  itemWidth: number,
  scrollLeft: number,
  viewWidth: number
): number | null {
  const itemRight = itemLeft + itemWidth
  if (itemWidth >= viewWidth) return itemLeft === scrollLeft ? null : itemLeft
  if (itemLeft < scrollLeft) return itemLeft
  if (itemRight > scrollLeft + viewWidth) return itemRight - viewWidth
  return null
}

export interface WheelLike {
  deltaX: number
  deltaY: number
  /** 0 = pixels, 1 = lines, 2 = pages (the browser's WheelEvent.deltaMode). */
  deltaMode: number
}

const PIXELS_PER_LINE = 16

/**
 * How far the strip should scroll for a wheel or trackpad gesture made over it, in pixels.
 * Zero when the strip does not overflow, so a wheel over a short strip does nothing at all.
 * Vertical wheels scroll the strip sideways; whichever axis moved more wins.
 */
export function wheelScrollAmount(event: WheelLike, scrollWidth: number, clientWidth: number): number {
  if (!(scrollWidth > clientWidth)) return 0
  const dominant = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!Number.isFinite(dominant) || dominant === 0) return 0
  if (event.deltaMode === 1) return dominant * PIXELS_PER_LINE
  if (event.deltaMode === 2) return dominant * clientWidth
  return dominant
}