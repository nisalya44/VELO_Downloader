import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import { historyClearSchema, historyRemoveSchema } from '@shared/schemas'
import type { AppWindow } from '../window/AppWindow'
import type { HistoryStore } from '../history/HistoryStore.ts'

function requireTrusted(appWindow: AppWindow, event: IpcMainInvokeEvent): void {
  if (!appWindow.isUiSender(event.sender) || event.senderFrame?.parent !== null) {
    throw new Error('Untrusted IPC sender')
  }
}

export function registerHistoryIpcHandlers(appWindow: AppWindow, history: HistoryStore): void {
  ipcMain.handle(IpcChannels.historyList, (event) => {
    requireTrusted(appWindow, event)
    return history.list()
  })
  ipcMain.handle(IpcChannels.historyRemove, (event, payload: unknown) => {
    requireTrusted(appWindow, event)
    history.remove(historyRemoveSchema.parse(payload))
  })
  ipcMain.handle(IpcChannels.historyClear, (event, payload: unknown) => {
    requireTrusted(appWindow, event)
    history.clear(historyClearSchema.parse(payload))
  })
}
