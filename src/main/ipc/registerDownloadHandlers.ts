import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { lstat } from 'node:fs/promises'
import type { DownloadAction } from '@shared/downloads'
import { IpcChannels } from '@shared/ipc-channels'
import {
  downloadActionRequestSchema,
  downloadBulkActionRequestSchema,
  mediaDownloadInputSchema
} from '@shared/schemas'
import type { WindowHub } from '../window/WindowHub'
import { DownloadFileManager } from '../downloads/DownloadFileManager.ts'
import { DownloadManager } from '../downloads/DownloadManager.ts'
import { createMediaDownloadRecord } from '../downloads/createMediaDownloadRecord.ts'
import { runBulkDownloadAction } from '../downloads/bulkActions.ts'
import { MediaDetectionCoordinator } from '../media/MediaDetectionCoordinator.ts'

function isTrustedSender(appWindow: WindowHub, event: IpcMainInvokeEvent): boolean {
  return appWindow.isUiSender(event.sender) && event.senderFrame?.parent === null
}

async function requireManagedCompletedFile(
  filePath: string | null,
  status: string,
  fileManager: DownloadFileManager
): Promise<string> {
  if (status !== 'completed' || filePath === null) {
    throw new Error('This download does not have a completed file to open.')
  }

  const absolutePath = await fileManager.resolveManagedFile(filePath)

  const info = await lstat(absolutePath)
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error('The completed download is not a regular file.')
  }
  return absolutePath
}

/** Registers download IPC. Raw media URLs and private download records never cross IPC. */
export function registerDownloadIpcHandlers(
  appWindow: WindowHub,
  manager: DownloadManager,
  mediaDetection: MediaDetectionCoordinator,
  fileManager: DownloadFileManager
): () => void {
  const unsubscribe = manager.subscribe((items) => {
    appWindow.sendDownloadItems(items)
  })

  ipcMain.handle(IpcChannels.downloadsList, (event) => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    return manager.list()
  })

  ipcMain.handle(IpcChannels.downloadsAddFromMedia, async (event, payload: unknown) => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = mediaDownloadInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Invalid media download request.')

    const record = createMediaDownloadRecord(
      mediaDetection,
      parsed.data.tabId,
      parsed.data.candidateId
    )
    return manager.add(record)
  })

  ipcMain.handle(IpcChannels.downloadsBulkAction, async (event, payload: unknown) => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = downloadBulkActionRequestSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Invalid download action request.')

    return runBulkDownloadAction(parsed.data.action, {
      list: () => manager.list(),
      pause: (id) => manager.pause(id),
      resume: (id) => manager.resume(id),
      retry: (id) => manager.retry(id),
      cancel: (id) => manager.cancel(id),
      remove: (id) => manager.remove(id),
      discardPartialFiles: async (id) => {
        const record = manager.getRecordForMainProcess(id)
        if (!record) return
        await fileManager.removePartial(record.partialPath)
        await fileManager.removeWorkDirectory(record.partialPath)
      }
    })
  })

  ipcMain.handle(IpcChannels.downloadsAction, async (event, payload: unknown) => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = downloadActionRequestSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Invalid download action request.')

    const { action, id } = parsed.data
    const item = manager.get(id)
    if (!item) throw new Error('Download was not found.')

    switch (action as DownloadAction) {
      case 'pause':
        await manager.pause(id)
        return
      case 'resume':
        await manager.resume(id)
        return
      case 'cancel':
        await manager.cancel(id)
        return
      case 'retry':
        await manager.retry(id)
        return
      case 'remove': {
        const record = manager.getRecordForMainProcess(id)
        if (!record) throw new Error('Download was not found.')
        if (!['failed', 'cancelled', 'completed'].includes(record.status)) {
          throw new Error('Only completed, failed or cancelled downloads can be removed from the list.')
        }
        await fileManager.removePartial(record.partialPath)
        await fileManager.removeWorkDirectory(record.partialPath)
        await manager.remove(id)
        return
      }
      case 'open-file': {
        const path = await requireManagedCompletedFile(item.filePath, item.status, fileManager)
        const error = await shell.openPath(path)
        if (error) throw new Error('Windows could not open this downloaded file.')
        return
      }
      case 'open-folder': {
        const path = await requireManagedCompletedFile(item.filePath, item.status, fileManager)
        shell.showItemInFolder(path)
        return
      }
    }
  })

  return unsubscribe
}
