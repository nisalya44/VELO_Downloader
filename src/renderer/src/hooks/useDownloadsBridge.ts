import { useEffect } from 'react'
import { useDownloadsStore } from '../stores/downloadsStore'
import { useUiStore } from '../stores/uiStore'

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'The download service is unavailable.'
}

/** Subscribes to main-process download snapshots and loads the persisted queue. */
export function useDownloadsBridge(): void {
  useEffect(() => {
    const api = window.velo?.downloads
    if (!api) {
      useUiStore.getState().showNotice('The download service is not available.')
      return
    }

    let active = true
    const unsubscribe = api.onItemsChanged((items) => {
      if (active) useDownloadsStore.getState().setItems(items)
    })

    void api.list().then(
      (items) => {
        if (active) useDownloadsStore.getState().setItems(items)
      },
      (error: unknown) => {
        if (active) useUiStore.getState().showNotice(errorText(error))
      }
    )

    return () => {
      active = false
      unsubscribe()
    }
  }, [])
}
