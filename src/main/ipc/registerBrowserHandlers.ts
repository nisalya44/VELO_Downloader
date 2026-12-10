import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import type { BrowserState } from '@shared/browser'
import type { MediaDetectionSnapshot } from '@shared/media'
import { IpcChannels } from '@shared/ipc-channels'
import { addressInputSchema, newTabInputSchema, tabIdSchema } from '@shared/schemas'
import type { TabManager } from '../browser/TabManager'
import { showTabMenu } from '../browser/tabMenu'
import type { WindowHub } from '../window/WindowHub'

/**
 * Browser commands from the trusted UI. Every handler checks the sender is the top frame of a
 * VELO window's UI view and validates the payload. Each window's UI only drives its own tabs.
 * Website views have no preload, so they cannot reach these.
 */
export function registerBrowserHandlers(hub: WindowHub): void {
  /** The tabs of the window that sent this message, or null for anyone else. */
  const tabsOf = (event: IpcMainEvent | IpcMainInvokeEvent): TabManager | null => {
    if (event.senderFrame?.parent !== null) return null
    return hub.contextForSender(event.sender)?.tabs ?? null
  }

  ipcMain.handle(IpcChannels.browserGetState, (event): BrowserState => {
    const tabs = tabsOf(event)
    if (tabs === null) throw new Error('Untrusted IPC sender')
    return tabs.getState()
  })

  ipcMain.handle(
    IpcChannels.mediaGetSnapshot,
    (event, payload: unknown): MediaDetectionSnapshot | null => {
      const tabs = tabsOf(event)
      if (tabs === null) throw new Error('Untrusted IPC sender')

      const parsed = tabIdSchema.safeParse(payload)

      if (!parsed.success) {
        throw new Error('Invalid media snapshot tab id')
      }

      return tabs.getMediaSnapshot(parsed.data)
    }
  )

  ipcMain.on(IpcChannels.browserNewTab, (event, payload: unknown) => {
    const tabs = tabsOf(event)
    const parsed = newTabInputSchema.safeParse(payload)
    if (tabs !== null && parsed.success) tabs.newTab(parsed.data)
  })

  ipcMain.on(IpcChannels.browserCloseTab, (event, payload: unknown) => {
    const tabs = tabsOf(event)
    const parsed = tabIdSchema.safeParse(payload)
    if (tabs !== null && parsed.success) tabs.closeTab(parsed.data)
  })

  ipcMain.on(IpcChannels.browserActivateTab, (event, payload: unknown) => {
    const tabs = tabsOf(event)
    const parsed = tabIdSchema.safeParse(payload)
    if (tabs !== null && parsed.success) tabs.activateTab(parsed.data)
  })

  ipcMain.on(IpcChannels.browserTabMenu, (event, payload: unknown) => {
    const tabs = tabsOf(event)
    const parsed = tabIdSchema.safeParse(payload)
    if (tabs !== null && parsed.success) showTabMenu(tabs, parsed.data)
  })

  ipcMain.on(IpcChannels.browserNavigate, (event, payload: unknown) => {
    const tabs = tabsOf(event)
    const parsed = addressInputSchema.safeParse(payload)
    if (tabs !== null && parsed.success) tabs.navigate(parsed.data)
  })

  ipcMain.on(IpcChannels.browserGoBack, (event) => tabsOf(event)?.goBack())
  ipcMain.on(IpcChannels.browserGoForward, (event) => tabsOf(event)?.goForward())
  ipcMain.on(IpcChannels.browserReload, (event) => tabsOf(event)?.reload())
  ipcMain.on(IpcChannels.browserStop, (event) => tabsOf(event)?.stop())
  ipcMain.on(IpcChannels.browserShowStartPage, (event) => tabsOf(event)?.showStartPage())
}
