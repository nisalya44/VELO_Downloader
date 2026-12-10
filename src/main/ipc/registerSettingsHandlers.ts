import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import type { AppWindow } from '../window/AppWindow'
import type { DownloadLocation } from '../downloads/DownloadLocation.ts'

function requireTrusted(appWindow: AppWindow, event: IpcMainInvokeEvent): void {
  if (!appWindow.isUiSender(event.sender) || event.senderFrame?.parent !== null) {
    throw new Error('Untrusted IPC sender')
  }
}

export function registerSettingsIpcHandlers(appWindow: AppWindow, location: DownloadLocation): void {
  ipcMain.handle(IpcChannels.settingsGetDownloadFolder, (event) => {
    requireTrusted(appWindow, event)
    return location.view
  })

  ipcMain.handle(IpcChannels.settingsChooseDownloadFolder, async (event) => {
    requireTrusted(appWindow, event)
    const options: OpenDialogOptions = {
      title: 'Choose where to create VELO_Downloads',
      defaultPath: location.view.path,
      properties: ['openDirectory', 'createDirectory']
    }
    const parent = BrowserWindow.fromWebContents(event.sender)
    const result = parent === null ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(parent, options)
    const chosen = result.filePaths[0]
    return result.canceled || chosen === undefined ? location.view : location.change(chosen)
  })

  ipcMain.handle(IpcChannels.settingsResetDownloadFolder, (event) => {
    requireTrusted(appWindow, event)
    return location.change(null)
  })
}
