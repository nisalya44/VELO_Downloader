/**
 * Pure state transition for a website renderer that has exited unexpectedly.
 * Kept independent of Electron so the transition can be unit-tested.
 */
export interface RendererCrashTransition {
  crashed: true
  loading: false
  exitFullscreen: boolean
}

export function getRendererCrashTransition(
  tabId: string,
  fullscreenTabId: string | null
): RendererCrashTransition {
  return {
    crashed: true,
    loading: false,
    exitFullscreen: fullscreenTabId === tabId
  }
}