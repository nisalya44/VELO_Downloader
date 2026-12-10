import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import type { BrowserState } from '@shared/browser'
import type { MediaDetectionSnapshot } from '@shared/media'
import { IpcChannels } from '@shared/ipc-channels'
import { addressInputSchema, newTabInputSchema, tabIdSchema } from '@shared/schemas'
import type { TabManager } from '../browser/TabManager'
import { showTabMenu } from '../browser/tabMenu'
import type { AppWindow } from '../window/AppWindow'

/**
 * Browser commands from the trusted UI. Every handler checks the sender is the UI view's
 * top frame and validates the payload. Website views have no preload, so they cannot reach these.
 */
export function registerBrowserHandlers(appWindow: AppWindow, tabs: TabManager): void {
  const isTrusted = (event: IpcMainEvent | IpcMainInvokeEvent): boolean =>
    appWindow.isUiSender(event.sender) && event.senderFrame?.parent === null

  ipcMain.handle(IpcChannels.browserGetState, (event): BrowserState => {
    if (!isTrusted(event)) throw new Error('Untrusted IPC sender')
    return tabs.getState()
  })

  ipcMain.handle(
    IpcChannels.mediaGetSnapshot,
    (event, payload: unknown): MediaDetectionSnapshot | null => {
      if (!isTrusted(event)) throw new Error('Untrusted IPC sender')

      const parsed = tabIdSchema.safeParse(payload)

      if (!parsed.success) {
        throw new Error('Invalid media snapshot tab id')
      }

      return tabs.getMediaSnapshot(parsed.data)
    }
  )

  ipcMain.on(IpcChannels.browserNewTab, (event, payload: unknown) => {
    if (!isTrusted(event)) return
    const parsed = newTabInputSchema.safeParse(payload)
    if (parsed.success) tabs.newTab(parsed.data)
  })

  ipcMain.on(IpcChannels.browserCloseTab, (event, payload: unknown) => {
    if (!isTrusted(event)) return
    const parsed = tabIdSchema.safeParse(payload)
    if (parsed.success) tabs.closeTab(parsed.data)
  })

  ipcMain.on(IpcChannels.browserActivateTab, (event, payload: unknown) => {
    if (!isTrusted(event)) return
    const parsed = tabIdSchema.safeParse(payload)
    if (parsed.success) tabs.activateTab(parsed.data)
  })

  ipcMain.on(IpcChannels.browserTabMenu, (event, payload: unknown) => {
    if (!isTrusted(event)) return
    const parsed = tabIdSchema.safeParse(payload)
    if (parsed.success) showTabMenu(tabs, parsed.data)
  })

  ipcMain.on(IpcChannels.browserNavigate, (event, payload: unknown) => {
    if (!isTrusted(event)) return
    const parsed = addressInputSchema.safeParse(payload)
    if (parsed.success) tabs.navigate(parsed.data)
  })

  ipcMain.on(IpcChannels.browserGoBack, (event) => {
    if (isTrusted(event)) tabs.goBack()
  })
  ipcMain.on(IpcChannels.browserGoForward, (event) => {
    if (isTrusted(event)) tabs.goForward()
  })
  ipcMain.on(IpcChannels.browserReload, (event) => {
    if (isTrusted(event)) tabs.reload()
  })
  ipcMain.on(IpcChannels.browserStop, (event) => {
    if (isTrusted(event)) tabs.stop()
  })
}