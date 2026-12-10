import { ipcMain } from 'electron'
import { detectionModeSchema } from '@shared/detection'
import { IpcChannels } from '@shared/ipc-channels'
import type { WindowHub } from '../window/WindowHub'

/**
 * Opens the detection list in its own window. Only a VELO window's main UI may ask (not the
 * detection window itself), and the payload must name one of the known lists.
 */
export function registerDetectionHandlers(hub: WindowHub): void {
  ipcMain.on(IpcChannels.detectionPopOut, (event, payload: unknown) => {
    if (event.senderFrame?.parent !== null) return

    const context = hub.contextForSender(event.sender)
    if (context === null || !context.window.isUiSender(event.sender)) return

    const parsed = detectionModeSchema.safeParse(payload)
    if (parsed.success) context.window.openDetectionPopout(parsed.data)
  })
}
