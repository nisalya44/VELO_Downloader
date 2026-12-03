import { app, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import { pageBoundsSchema } from '@shared/schemas'
import type { AppInfo, PageBounds, SecurityReport } from '@shared/types'
import type { AppWindow } from '../window/AppWindow'

/**
 * Registers every IPC handler. Each one rejects callers that are not the
 * top frame of the trusted UI view, and validates untrusted payloads.
 */
export function registerIpcHandlers(appWindow: AppWindow): void {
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
    return appWindow.getSecurityReport()
  })

  ipcMain.handle(IpcChannels.layoutGetPageBounds, (event): PageBounds => {
    if (!isTrusted(event)) throw new Error('Untrusted IPC sender')
    return appWindow.layout.getPageBounds()
  })

  ipcMain.on(IpcChannels.layoutSetPageBounds, (event, payload: unknown) => {
    if (!isTrusted(event)) return
    const parsed = pageBoundsSchema.safeParse(payload)
    if (!parsed.success) return
    appWindow.layout.setPageBounds(parsed.data)
  })
}