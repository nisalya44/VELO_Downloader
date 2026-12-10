/**
 * Small pure rules used by the browser engine. No imports, so they can be unit-tested directly.
 */

/** Which addresses a frame may navigate to. Main frames: http and https only. */
export function isAllowedFrameNavigation(rawUrl: string, isMainFrame: boolean): boolean {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (isMainFrame) {
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname !== '' &&
      url.username === '' &&
      url.password === ''
    )
  }
  // Sub-frames (ads, embedded players) also use a few harmless internal schemes.
  if (url.protocol === 'about:') return rawUrl === 'about:blank' || rawUrl === 'about:srcdoc'
  return (
    url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'blob:' || url.protocol === 'data:'
  )
}

const MULTI_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au',
  'co.jp', 'co.in', 'co.nz', 'co.za', 'com.br', 'com.lk', 'com.sg', 'com.my'
])

/** Rough "site" of a host: last two labels, or last three for suffixes like co.uk. */
export function getSiteKey(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.')
  if (labels.length <= 2) return labels.join('.')
  const lastTwo = labels.slice(-2).join('.')
  return MULTI_PART_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo
}

/** True when both addresses belong to the same website (www.x.com and cdn.x.com match). */
export function isSameSite(urlA: string, urlB: string): boolean {
  try {
    const a = new URL(urlA)
    const b = new URL(urlB)
    if (a.hostname === '' || b.hostname === '') return false
    return getSiteKey(a.hostname) === getSiteKey(b.hostname)
  } catch {
    return false
  }
}

/**
 * Whether a page-requested pop-up may become a VELO tab. Pop-up ads open other websites, and
 * ad scripts can fake Ctrl+click, so only same-site pop-ups are allowed. To open a link on
 * another site, copy it into the address bar.
 */
export function shouldOpenPopupAsTab(popupUrl: string, pageUrl: string): boolean {
  if (!isAllowedFrameNavigation(popupUrl, true)) return false
  try {
    if (new URL(popupUrl).hostname === 'undefined') return false
  } catch {
    return false
  }
  return isSameSite(popupUrl, pageUrl)
}

/** Which tab becomes active after one closes: the tab that took its place, else the one before it. */
export function nextActiveAfterClose(ids: readonly string[], activeId: string, closedId: string): string | null {
  const remaining = ids.filter((id) => id !== closedId)
  if (remaining.length === 0) return null
  if (activeId !== closedId) return remaining.includes(activeId) ? activeId : remaining[0]
  const index = ids.indexOf(closedId)
  return remaining[Math.min(Math.max(index, 0), remaining.length - 1)]
}

/** Limits how many tabs one page may open on its own (popup spam protection). */
export class PopupThrottle {
  private readonly stamps: number[] = []
  private readonly max: number
  private readonly windowMs: number

  constructor(max = 3, windowMs = 5000) {
    this.max = max
    this.windowMs = windowMs
  }

  allow(now: number): boolean {
    while (this.stamps.length > 0 && now - this.stamps[0] >= this.windowMs) this.stamps.shift()
    if (this.stamps.length >= this.max) return false
    this.stamps.push(now)
    return true
  }
}

/** Tab order after pinning or unpinning: pinned tabs come first, otherwise the order is kept. */
export function pinnedFirst<T extends { pinned: boolean }>(tabs: readonly T[]): T[] {
  return [...tabs.filter((tab) => tab.pinned), ...tabs.filter((tab) => !tab.pinned)]
}

/** Which tabs "close other tabs" or "close tabs to the right" would close. Pinned tabs stay open. */
export function tabsToClose(
  tabs: ReadonlyArray<{ id: string; pinned: boolean }>,
  targetId: string,
  which: 'others' | 'right'
): string[] {
  const index = tabs.findIndex((tab) => tab.id === targetId)
  if (index === -1) return []
  return tabs
    .filter((tab, position) => !tab.pinned && tab.id !== targetId && (which === 'others' || position > index))
    .map((tab) => tab.id)
}
