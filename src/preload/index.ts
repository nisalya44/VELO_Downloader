import { contextBridge, ipcRenderer } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import type { VeloApi } from '@shared/types'

// The ONLY surface the UI can reach. No raw ipcRenderer is ever exposed.
const api: VeloApi = {
  getAppInfo: () => ipcRenderer.invoke(IpcChannels.appGetInfo),
  getSecurityReport: () => ipcRenderer.invoke(IpcChannels.securityGetReport),
  getPageBounds: () => ipcRenderer.invoke(IpcChannels.layoutGetPageBounds),
  setPageBounds: (bounds) => ipcRenderer.send(IpcChannels.layoutSetPageBounds, bounds)
}

contextBridge.exposeInMainWorld('velo', api)