import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import type { ScheduleState } from '@shared/schedule'
import { scheduleStartSchema, scheduleWindowSchema } from '@shared/schemas'
import type { WindowHub } from '../window/WindowHub'
import type { DownloadScheduler } from '../downloads/DownloadScheduler.ts'

function isTrustedSender(appWindow: WindowHub, event: IpcMainInvokeEvent): boolean {
  return appWindow.isUiSender(event.sender) && event.senderFrame?.parent === null
}

/**
 * Registers the schedule IPC. The renderer can read the schedule, change the daily window and give a
 * download its own start time. Every payload is validated again here, and the scheduler checks the rest.
 */
export function registerScheduleIpcHandlers(appWindow: WindowHub, scheduler: DownloadScheduler): () => void {
  const unsubscribe = scheduler.subscribe((state) => appWindow.sendScheduleState(state))

  ipcMain.handle(IpcChannels.scheduleGet, (event): ScheduleState => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    return scheduler.getState()
  })

  ipcMain.handle(IpcChannels.scheduleSetWindow, async (event, payload: unknown): Promise<ScheduleState> => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = scheduleWindowSchema.safeParse(payload)
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Invalid schedule.')
    return scheduler.setWindow(parsed.data)
  })

  ipcMain.handle(IpcChannels.scheduleSetStart, async (event, payload: unknown): Promise<ScheduleState> => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = scheduleStartSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Invalid start time.')
    return scheduler.setStart(parsed.data.id, parsed.data.startAt)
  })

  return unsubscribe
}
