import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BrowserApi, BrowserEvent } from '@shared/browser'
import { IpcChannels } from '@shared/ipc-channels'
import type { VeloApi } from '@shared/types'

const browser: BrowserApi = {
  getState: () => ipcRenderer.invoke(IpcChannels.browserGetState),
  getMediaSnapshot: (tabId) => ipcRenderer.invoke(IpcChannels.mediaGetSnapshot, tabId),
  newTab: (input) => ipcRenderer.send(IpcChannels.browserNewTab, input),
  closeTab: (tabId) => ipcRenderer.send(IpcChannels.browserCloseTab, tabId),
  activateTab: (tabId) => ipcRenderer.send(IpcChannels.browserActivateTab, tabId),
  navigate: (input) => ipcRenderer.send(IpcChannels.browserNavigate, input),
  goBack: () => ipcRenderer.send(IpcChannels.browserGoBack),
  goForward: () => ipcRenderer.send(IpcChannels.browserGoForward),
  reload: () => ipcRenderer.send(IpcChannels.browserReload),
  stop: () => ipcRenderer.send(IpcChannels.browserStop),
  onEvent: (listener) => {
    // The event object is never handed to the page; only the payload the main process sent.
    const handler = (_event: IpcRendererEvent, payload: BrowserEvent): void => listener(payload)
    ipcRenderer.on(IpcChannels.browserEvent, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.browserEvent, handler)
    }
  }
}

// The ONLY surface the UI can reach. No raw ipcRenderer is ever exposed.
const api: VeloApi = {
  getAppInfo: () => ipcRenderer.invoke(IpcChannels.appGetInfo),
  getSecurityReport: () => ipcRenderer.invoke(IpcChannels.securityGetReport),
  getPageBounds: () => ipcRenderer.invoke(IpcChannels.layoutGetPageBounds),
  setPageBounds: (bounds) => ipcRenderer.send(IpcChannels.layoutSetPageBounds, bounds),
  browser
}

contextBridge.exposeInMainWorld('velo', api)