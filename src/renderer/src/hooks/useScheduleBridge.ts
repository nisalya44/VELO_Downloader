import { useEffect } from 'react'
import { useScheduleStore } from '../stores/scheduleStore'
import { useUiStore } from '../stores/uiStore'

/** Loads the download schedule and keeps it in step with the main process. */
export function useScheduleBridge(): void {
  useEffect(() => {
    const api = window.velo?.schedule
    if (!api) {
      useUiStore.getState().showNotice('The download schedule is not available.')
      return
    }

    let active = true
    const unsubscribe = api.onChanged((state) => {
      if (active) useScheduleStore.getState().setState(state)
    })
    void api.get().then(
      (state) => {
        if (active) useScheduleStore.getState().setState(state)
      },
      (error: unknown) => {
        if (active) useUiStore.getState().showNotice(error instanceof Error ? error.message : 'The schedule could not be loaded.')
      }
    )

    return () => {
      active = false
      unsubscribe()
    }
  }, [])
}
