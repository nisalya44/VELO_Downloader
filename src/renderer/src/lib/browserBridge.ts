/**
 * Connects the browser engine in the main process to the renderer.
 * Pure logic with no React and no store imports, so it can be unit-tested with a fake API.
 *
 * The main process owns every tab. It sends a COMPLETE snapshot after each change, but sends
 * nothing at startup, so the renderer must also ask once with getState().
 *
 * Start-up rule: subscribe first, then ask. A snapshot event that arrives before the answer is
 * at least as current as the answer will be once all pending events are delivered, so the
 * answer is used only if no snapshot event has arrived yet. This never lets an old answer
 * overwrite newer state, and the state converges even if the answer arrives late.
 */
import type { BrowserApi, BrowserEvent, BrowserState, UiCommand } from '@shared/browser'

export interface BrowserBridgeHandlers {
  onState(state: BrowserState): void
  onNotice(text: string): void
  onCommand(command: UiCommand): void
  /** The browser engine could not be reached, and no state ever arrived. */
  onUnavailable(): void
}

/** Starts listening. Returns stop(), which is safe to call more than once. */
export function startBrowserBridge(
  api: Pick<BrowserApi, 'getState' | 'onEvent'>,
  handlers: BrowserBridgeHandlers
): () => void {
  let stopped = false
  let sawState = false

  const unsubscribe = api.onEvent((event: BrowserEvent) => {
    if (stopped) return
    switch (event.type) {
      case 'state':
        sawState = true
        handlers.onState(event.state)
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
        if (state !== null && !stopped && !sawState) handlers.onState(state)
      },
      () => {
        if (!stopped && !sawState) handlers.onUnavailable()
      }
    )

  return () => {
    if (stopped) return
    stopped = true
    unsubscribe()
  }
}