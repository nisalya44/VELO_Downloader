import { app, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import { pageBoundsSchema } from '@shared/schemas'
import type { AppInfo, PageBounds, SecurityReport } from '@shared/types'
import type { WindowHub } from '../window/WindowHub'

/**
 * Registers every IPC handler. Each one rejects callers that are not the
 * top frame of the trusted UI view, and validates untrusted payloads.
 */
export function registerIpcHandlers(appWindow: WindowHub): void {
  const isTrusted = (event: IpcMainEvent | IpcMainInvokeEvent): boolean =>
    appWindow.isUiSender(event.sender) && event.senderFrame?.parent === null

  ipcMain.handle(IpcChannels.appGetInfo, (event): AppInfo => {
    if (!isTrusted(event)) throw new Error('Untrusted IPC sender')
    return {
      name: app.getName(),
      version: app.getVersion(),
      electron: process.versions.electron,
      chromium: process.versions.chrome,
      node: process.versions.node,
      v8: process.versions.v8,
      platform: process.platform,
      arch: process.arch,
      isPackaged: app.isPackaged
    }
  })

  ipcMain.handle(IpcChannels.securityGetReport, (event): SecurityReport => {
    if (!isTrusted(event)) throw new Error('Untrusted IPC sender')
    const context = appWindow.contextForSender(event.sender)
    if (context === null) throw new Error('Untrusted IPC sender')
    return context.window.getSecurityReport()
  })

  ipcMain.handle(IpcChannels.layoutGetPageBounds, (event): PageBounds => {
    if (!isTrusted(event)) throw new Error('Untrusted IPC sender')
    const context = appWindow.contextForSender(event.sender)
    if (context === null) throw new Error('Untrusted IPC sender')
    return context.window.layout.getPageBounds()
  })

  ipcMain.on(IpcChannels.layoutSetPageBounds, (event, payload: unknown) => {
    if (!isTrusted(event)) return
    const parsed = pageBoundsSchema.safeParse(payload)
    if (!parsed.success) return
    appWindow.contextForSender(event.sender)?.window.layout.setPageBounds(parsed.data)
  })
}