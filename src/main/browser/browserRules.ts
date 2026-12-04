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

/** Removes the Electron and app-name tokens so websites see an ordinary Chromium browser. */
export function cleanUserAgent(userAgent: string): string {
  return userAgent.replace(/\s(?:Electron|velo)\/\S+/gi, '').trim()
}