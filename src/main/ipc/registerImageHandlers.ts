import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { DownloadItemView } from '@shared/downloads'
import type { ImageScanView } from '@shared/images'
import { IpcChannels } from '@shared/ipc-channels'
import { imageAddRequestSchema, imageScanTabSchema } from '@shared/schemas'
import type { AppWindow } from '../window/AppWindow'
import type { TabManager } from '../browser/TabManager'
import type { DownloadManager } from '../downloads/DownloadManager.ts'
import type { DownloadFileManager } from '../downloads/DownloadFileManager.ts'
import type { HistoryStore } from '../history/HistoryStore.ts'
import { historyUrl } from '../history/historyEvents.ts'
import { groupIntoFolder } from '../downloads/groupIntoFolder.ts'
import type { ImageService } from '../images/ImageService.ts'

function isTrustedSender(appWindow: AppWindow, event: IpcMainInvokeEvent): boolean {
  return appWindow.isUiSender(event.sender) && event.senderFrame?.parent === null
}

/**
 * Registers the image detection IPC. The renderer names a tab, receives URL-free descriptions of
 * its pictures, and queues them by ID. Picture addresses never come back to the renderer.
 */
export function registerImageIpcHandlers(
  appWindow: AppWindow,
  tabs: TabManager,
  service: ImageService,
  manager: DownloadManager,
  fileManager: DownloadFileManager,
  history: HistoryStore
): void {
  ipcMain.handle(IpcChannels.imagesScanTab, async (event, payload: unknown): Promise<ImageScanView> => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = imageScanTabSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Invalid request.')

    const url = tabs.getPageUrlForMainProcess(parsed.data.tabId)
    if (url === null) throw new Error('Open a web page in this tab first.')

    history.add('activity', 'Looked for images on a page', historyUrl(url) ?? '', historyUrl(url))
    const raw = await tabs.getPageImagesForMainProcess(parsed.data.tabId)
    return service.scan(url, raw, undefined, tabs.getPageTitleForMainProcess(parsed.data.tabId))
  })

  ipcMain.handle(IpcChannels.imagesAdd, async (event, payload: unknown): Promise<DownloadItemView[]> => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = imageAddRequestSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Invalid download request.')

    const records = await groupIntoFolder(service.createRecords(parsed.data.scanId, parsed.data.picks), fileManager)
    const added: DownloadItemView[] = []
    for (const record of records) added.push(await manager.add(record))
    return added
  })
}
