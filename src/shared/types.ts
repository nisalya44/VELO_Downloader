import type { BrowserApi } from './browser'
import type { DownloadsApi } from './downloads'
import type { SettingsApi } from './settings'
import type { HistoryApi } from './history'
import type { ExtractorApi } from './extractor'
import type { ScheduleApi } from './schedule'
import type { ImagesApi } from './images'
import type { AccountApi } from './account'
import type { AppMenuApi } from './appMenu'
import type { DetectionApi } from './detection'

export interface AppInfo {
  name: string
  version: string
  electron: string
  chromium: string
  node: string
  v8: string
  platform: string
  arch: string
  isPackaged: boolean
}

/** Rectangle (in DIPs, relative to the window content area) where website views are drawn. */
export interface PageBounds {
  x: number
  y: number
  width: number
  height: number
}

/** The web preferences the main process actually applied to the trusted UI view. */
export interface SecurityReport {
  contextIsolation: boolean
  nodeIntegration: boolean
  sandbox: boolean
  webSecurity: boolean
}

/** The only API the UI can reach. Exposed as window.velo by the preload script. */
export interface VeloApi {
  getAppInfo(): Promise<AppInfo>
  getSecurityReport(): Promise<SecurityReport>
  setPageBounds(bounds: PageBounds): void
  getPageBounds(): Promise<PageBounds>
  browser: BrowserApi
  downloads: DownloadsApi
  settings: SettingsApi
  history: HistoryApi
  extractor: ExtractorApi
  schedule: ScheduleApi
  images: ImagesApi
  account: AccountApi
  appMenu: AppMenuApi
  detection: DetectionApi
}