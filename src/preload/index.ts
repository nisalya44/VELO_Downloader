import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BrowserApi, BrowserEvent } from '@shared/browser'
import type { DownloadsApi, DownloadItemView } from '@shared/downloads'
import type { ExtractorApi } from '@shared/extractor'
import type { ScheduleApi, ScheduleState } from '@shared/schedule'
import type { ImagesApi } from '@shared/images'
import type { SettingsApi } from '@shared/settings'
import type { HistoryApi } from '@shared/history'
import type { AccountApi, AccountState } from '@shared/account'
import type { AppMenuAnchor, AppMenuApi } from '@shared/appMenu'
import type { DetectionApi } from '@shared/detection'
import { IpcChannels } from '@shared/ipc-channels'
import type { VeloApi } from '@shared/types'

const browser: BrowserApi = {
  getState: () => ipcRenderer.invoke(IpcChannels.browserGetState),
  getMediaSnapshot: (tabId) => ipcRenderer.invoke(IpcChannels.mediaGetSnapshot, tabId),
  newTab: (input) => ipcRenderer.send(IpcChannels.browserNewTab, input),
  closeTab: (tabId) => ipcRenderer.send(IpcChannels.browserCloseTab, tabId),
  activateTab: (tabId) => ipcRenderer.send(IpcChannels.browserActivateTab, tabId),
  showTabMenu: (tabId) => ipcRenderer.send(IpcChannels.browserTabMenu, tabId),
  navigate: (input) => ipcRenderer.send(IpcChannels.browserNavigate, input),
  goBack: () => ipcRenderer.send(IpcChannels.browserGoBack),
  goForward: () => ipcRenderer.send(IpcChannels.browserGoForward),
  reload: () => ipcRenderer.send(IpcChannels.browserReload),
  stop: () => ipcRenderer.send(IpcChannels.browserStop),
  showStartPage: () => ipcRenderer.send(IpcChannels.browserShowStartPage),
  onEvent: (listener) => {
    // The event object is never handed to the page; only the payload the main process sent.
    const handler = (_event: IpcRendererEvent, payload: BrowserEvent): void => listener(payload)
    ipcRenderer.on(IpcChannels.browserEvent, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.browserEvent, handler)
    }
  }
}

const downloads: DownloadsApi = {
  list: () => ipcRenderer.invoke(IpcChannels.downloadsList),
  addFromMedia: (input) => ipcRenderer.invoke(IpcChannels.downloadsAddFromMedia, input),
  performAction: (action, id) => ipcRenderer.invoke(IpcChannels.downloadsAction, { action, id }),
  performBulkAction: (action) => ipcRenderer.invoke(IpcChannels.downloadsBulkAction, { action }),
  onItemsChanged: (listener) => {
    const handler = (_event: IpcRendererEvent, items: DownloadItemView[]): void => listener(items)
    ipcRenderer.on(IpcChannels.downloadsChanged, handler)
    return () => ipcRenderer.removeListener(IpcChannels.downloadsChanged, handler)
  }
}

const extractor: ExtractorApi = {
  getStatus: () => ipcRenderer.invoke(IpcChannels.extractorGetStatus),
  probeTab: (tabId) => ipcRenderer.invoke(IpcChannels.extractorProbeTab, { tabId }),
  probeTabAudio: (tabId) => ipcRenderer.invoke(IpcChannels.extractorProbeTabAudio, { tabId }),
  probeUrl: (url) => ipcRenderer.invoke(IpcChannels.extractorProbeUrl, { url }),
  addFromProbe: (input) =>
    ipcRenderer.invoke(IpcChannels.extractorAddFromProbe, {
      probeId: input.probeId,
      optionId: input.optionId,
      captionIds: input.captionIds,
      entryIds: input.entryIds,
      // Without this the "Merge thumbnail into the file" checkbox never reaches the main process.
      embedThumbnail: input.embedThumbnail,
      // Without this a download chosen to start later would start right away.
      startAt: input.startAt
    })
}

const schedule: ScheduleApi = {
  get: () => ipcRenderer.invoke(IpcChannels.scheduleGet),
  setWindow: (config) =>
    ipcRenderer.invoke(IpcChannels.scheduleSetWindow, {
      enabled: config.enabled,
      startTime: config.startTime,
      endTime: config.endTime
    }),
  setStart: (downloadId, startAt) => ipcRenderer.invoke(IpcChannels.scheduleSetStart, { id: downloadId, startAt }),
  onChanged: (listener) => {
    const handler = (_event: IpcRendererEvent, state: ScheduleState): void => listener(state)
    ipcRenderer.on(IpcChannels.scheduleChanged, handler)
    return () => ipcRenderer.removeListener(IpcChannels.scheduleChanged, handler)
  }
}

const images: ImagesApi = {
  scanTab: (tabId) => ipcRenderer.invoke(IpcChannels.imagesScanTab, { tabId }),
  addImages: (input) =>
    ipcRenderer.invoke(IpcChannels.imagesAdd, {
      scanId: input.scanId,
      picks: input.picks.map((pick) => ({ imageId: pick.imageId, optionId: pick.optionId }))
    })
}

const settings: SettingsApi = {
  getDownloadFolder: () => ipcRenderer.invoke(IpcChannels.settingsGetDownloadFolder),
  chooseDownloadFolder: () => ipcRenderer.invoke(IpcChannels.settingsChooseDownloadFolder),
  resetDownloadFolder: () => ipcRenderer.invoke(IpcChannels.settingsResetDownloadFolder),
  setTheme: (theme) => ipcRenderer.send(IpcChannels.settingsSetTheme, theme)
}

const history: HistoryApi = {
  list: () => ipcRenderer.invoke(IpcChannels.historyList),
  remove: (id) => ipcRenderer.invoke(IpcChannels.historyRemove, id),
  clear: (type) => ipcRenderer.invoke(IpcChannels.historyClear, type)
}

const account: AccountApi = {
  getState: () => ipcRenderer.invoke(IpcChannels.accountGetState),
  signIn: () => ipcRenderer.invoke(IpcChannels.accountSignIn),
  cancelSignIn: () => ipcRenderer.invoke(IpcChannels.accountCancelSignIn),
  signOut: () => ipcRenderer.invoke(IpcChannels.accountSignOut),
  showMenu: () => ipcRenderer.send(IpcChannels.accountShowMenu),
  onChange: (listener) => {
    const handler = (_event: IpcRendererEvent, state: AccountState): void => listener(state)
    ipcRenderer.on(IpcChannels.accountChanged, handler)
    return () => ipcRenderer.removeListener(IpcChannels.accountChanged, handler)
  }
}

const appMenu: AppMenuApi = {
  toggle: (anchor) => ipcRenderer.send(IpcChannels.appMenuToggle, anchor),
  close: () => ipcRenderer.send(IpcChannels.appMenuClose),
  run: (command) => ipcRenderer.send(IpcChannels.appMenuRun, command),
  onStateChange: (listener) => {
    const handler = (_event: IpcRendererEvent, open: boolean): void => listener(open === true)
    ipcRenderer.on(IpcChannels.appMenuState, handler)
    return () => ipcRenderer.removeListener(IpcChannels.appMenuState, handler)
  },
  onOpen: (listener) => {
    const handler = (_event: IpcRendererEvent, anchor: AppMenuAnchor): void => listener(anchor)
    ipcRenderer.on(IpcChannels.appMenuOpen, handler)
    return () => ipcRenderer.removeListener(IpcChannels.appMenuOpen, handler)
  }
}

const detection: DetectionApi = {
  popOut: (mode) => ipcRenderer.send(IpcChannels.detectionPopOut, mode)
}

// The ONLY surface the UI can reach. No raw ipcRenderer is ever exposed.
const api: VeloApi = {
  getAppInfo: () => ipcRenderer.invoke(IpcChannels.appGetInfo),
  getSecurityReport: () => ipcRenderer.invoke(IpcChannels.securityGetReport),
  getPageBounds: () => ipcRenderer.invoke(IpcChannels.layoutGetPageBounds),
  setPageBounds: (bounds) => ipcRenderer.send(IpcChannels.layoutSetPageBounds, bounds),
  browser,
  downloads,
  extractor,
  images,
  settings,
  history,
  account,
  appMenu,
  schedule,
  detection
}

contextBridge.exposeInMainWorld('velo', api)