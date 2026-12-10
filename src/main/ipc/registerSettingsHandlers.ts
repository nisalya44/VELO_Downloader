import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import type { WindowHub } from '../window/WindowHub'
import type { DownloadLocation } from '../downloads/DownloadLocation.ts'
import type { HistoryStore } from '../history/HistoryStore.ts'

function requireTrusted(appWindow: WindowHub, event: IpcMainInvokeEvent): void {
  if (!appWindow.isUiSender(event.sender) || event.senderFrame?.parent !== null) {
    throw new Error('Untrusted IPC sender')
  }
}

export function registerSettingsIpcHandlers(appWindow: WindowHub, location: DownloadLocation, history: HistoryStore): void {
  const change = async (directory: string | null) => {
    const view = await location.change(directory)
    history.add('activity', 'Download location changed', view.path)
    return view
  }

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
    return result.canceled || chosen === undefined ? location.view : change(chosen)
  })

  ipcMain.handle(IpcChannels.settingsResetDownloadFolder, (event) => {
    requireTrusted(appWindow, event)
    return change(null)
  })
}
