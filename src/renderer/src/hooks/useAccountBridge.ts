import { useEffect } from 'react'
import { useAccountStore } from '../stores/accountStore'
import { useUiStore } from '../stores/uiStore'

/**
 * Mirrors the Google account state from the main process. Subscribes before asking for the current
 * state, so a change that happens in between is not lost. A failed sign-in shows its reason once.
 */
export function useAccountBridge(): void {
  useEffect(() => {
    const api = window.velo?.account
    if (!api) return

    let stopped = false
    const unsubscribe = api.onChange((state) => {
      if (stopped) return
      useAccountStore.getState().apply(state)
      if (state.status === 'signed-out' && state.error !== null) useUiStore.getState().showNotice(state.error)
    })

    void api
      .getState()
      .then((state) => {
        if (!stopped && useAccountStore.getState().account === null) useAccountStore.getState().apply(state)
      })
      .catch(() => undefined)

    return () => {
      stopped = true
      unsubscribe()
    }
  }, [])
}
