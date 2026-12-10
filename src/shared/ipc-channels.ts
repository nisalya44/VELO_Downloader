/** Single source of truth for IPC channel names. Only these channels exist. */
export const IpcChannels = {
  appGetInfo: 'app:get-info',
  securityGetReport: 'security:get-report',
  layoutSetPageBounds: 'layout:set-page-bounds',
  layoutGetPageBounds: 'layout:get-page-bounds',
  browserGetState: 'browser:get-state',
  mediaGetSnapshot: 'media:get-snapshot',
  browserNewTab: 'browser:new-tab',
  browserCloseTab: 'browser:close-tab',
  browserActivateTab: 'browser:activate-tab',
  browserNavigate: 'browser:navigate',
  browserGoBack: 'browser:go-back',
  browserGoForward: 'browser:go-forward',
  browserReload: 'browser:reload',
  browserStop: 'browser:stop',
  browserEvent: 'browser:event',
  downloadsList: 'downloads:list',
  downloadsAddFromMedia: 'downloads:add-from-media',
  downloadsAction: 'downloads:action',
  downloadsChanged: 'downloads:changed',
  extractorGetStatus: 'extractor:get-status',
  extractorProbeTab: 'extractor:probe-tab',
  extractorProbeTabAudio: 'extractor:probe-tab-audio',
  extractorProbeUrl: 'extractor:probe-url',
  extractorAddFromProbe: 'extractor:add-from-probe',
  imagesScanTab: 'images:scan-tab',
  imagesAdd: 'images:add',
  settingsGetDownloadFolder: 'settings:get-download-folder',
  settingsChooseDownloadFolder: 'settings:choose-download-folder',
  settingsResetDownloadFolder: 'settings:reset-download-folder'
} as const

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]