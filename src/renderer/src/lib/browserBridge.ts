/**
 * Connects the browser engine in the main process to the renderer.
 *
 * The main process owns browser tabs and media candidates.
 * The renderer mirrors their sanitized snapshots only.
 *
 * Startup subscribes before requesting browser state. Once the first
 * browser snapshot is known, media snapshots are fetched for every live
 * tab. Live media events are accepted only for known tabs.
 */
import type { BrowserApi, BrowserEvent, BrowserState, UiCommand } from '@shared/browser'
import type { MediaDetectionSnapshot } from '@shared/media'

export interface BrowserBridgeHandlers {
  onState(state: BrowserState): void
  onMediaSnapshot(snapshot: MediaDetectionSnapshot): void
  onNotice(text: string): void
  onCommand(command: UiCommand): void
  onUnavailable(): void
}

/** Starts listening. Returns stop(), which is safe to call more than once. */
export function startBrowserBridge(
  api: Pick<BrowserApi, 'getState' | 'getMediaSnapshot' | 'onEvent'>,
  handlers: BrowserBridgeHandlers
): () => void {
  let stopped = false
  let sawState = false

  const liveTabIds = new Set<string>()
  const requestedMediaSnapshots = new Set<string>()

  /**
   * Reconcile live tabs and request one initial media snapshot for each.
   * Pending answers for tabs that have since closed are discarded.
   */
  const syncMediaSnapshots = (state: BrowserState): void => {
    const nextTabIds = new Set(state.tabs.map((tab) => tab.id))

    for (const tabId of requestedMediaSnapshots) {
      if (!nextTabIds.has(tabId)) {
        requestedMediaSnapshots.delete(tabId)
      }
    }

    liveTabIds.clear()

    for (const tabId of nextTabIds) {
      liveTabIds.add(tabId)
    }

    for (const tab of state.tabs) {
      if (requestedMediaSnapshots.has(tab.id)) continue

      requestedMediaSnapshots.add(tab.id)

      void Promise.resolve()
        .then(() => (stopped ? null : api.getMediaSnapshot(tab.id)))
        .then((snapshot) => {
          if (
            !stopped &&
            snapshot !== null &&
            snapshot !== undefined &&
            liveTabIds.has(tab.id)
          ) {
            handlers.onMediaSnapshot(snapshot)
          }
        })
        .catch(() => {
          // Browser state remains usable even if one media snapshot is unavailable.
        })
    }
  }

  const applyState = (state: BrowserState): void => {
    sawState = true
    syncMediaSnapshots(state)
    handlers.onState(state)
  }

  const unsubscribe = api.onEvent((event: BrowserEvent) => {
    if (stopped) return

    switch (event.type) {
      case 'state':
        applyState(event.state)
        break

      case 'media-state':
        if (liveTabIds.has(event.snapshot.tabId)) {
          handlers.onMediaSnapshot(event.snapshot)
        }
        break

      case 'notice':
        handlers.onNotice(event.text)
        break

      case 'command':
        handlers.onCommand(event.command)
        break
    }
  })

  void Promise.resolve()
    .then(() => (stopped ? null : api.getState()))
    .then(
      (state) => {
        if (state !== null && !stopped && !sawState) {
          applyState(state)
        }
      },
      () => {
        if (!stopped && !sawState) handlers.onUnavailable()
      }
    )

  return () => {
    if (stopped) return

    stopped = true
    liveTabIds.clear()
    requestedMediaSnapshots.clear()
    unsubscribe()
  }
}