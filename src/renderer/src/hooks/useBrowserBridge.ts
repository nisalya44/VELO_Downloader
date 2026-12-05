import { useEffect, useRef } from 'react'
import { startBrowserBridge } from '../lib/browserBridge'
import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'

interface PendingNotice {
  text: string
  receivedAt: number
}

const NOTICE_FULLSCREEN_MAX_AGE_MS = 10_000

/**
 * Mirrors the main process's browser state into the renderer.
 * Notifications are held while HTML5 fullscreen covers the VELO interface.
 */
export function useBrowserBridge(): void {
  const fullscreenRef = useRef(useTabsStore.getState().fullscreen)
  const pendingNoticeRef = useRef<PendingNotice | null>(null)

  useEffect(() => {
    const api = window.velo?.browser

    if (!api) {
      useTabsStore.getState().markUnavailable()
      useUiStore.getState().showNotice('The browser engine is not available.')
      return
    }

    return startBrowserBridge(api, {
      onState: (state) => {
        const wasFullscreen = fullscreenRef.current

        if (!wasFullscreen && state.fullscreen) {
          const currentNotice = useUiStore.getState().notice
          if (currentNotice) {
            pendingNoticeRef.current = {
              text: currentNotice.text,
              receivedAt: currentNotice.createdAt
            }
          }
        }

        useTabsStore.getState().applyState(state)
        fullscreenRef.current = state.fullscreen

        if (wasFullscreen && !state.fullscreen) {
          const pending = pendingNoticeRef.current
          pendingNoticeRef.current = null

          if (pending) {
            const age = Date.now() - pending.receivedAt
            if (age >= 0 && age < NOTICE_FULLSCREEN_MAX_AGE_MS) {
              useUiStore.getState().showNotice(pending.text)
            }
          }
        }
      },

      onNotice: (text) => {
        if (fullscreenRef.current) {
          pendingNoticeRef.current = {
            text,
            receivedAt: Date.now()
          }
          return
        }

        useUiStore.getState().showNotice(text)
      },

      onCommand: (command) => {
        switch (command) {
          case 'focus-address': {
            const ui = useUiStore.getState()
            ui.setView('browser')
            ui.requestAddressFocus()
            break
          }

          case 'open-downloads':
            useUiStore.getState().setView('downloads')
            break
        }
      },

      onUnavailable: () => {
        useTabsStore.getState().markUnavailable()
        useUiStore.getState().showNotice('The browser engine is not available.')
      }
    })
  }, [])
}