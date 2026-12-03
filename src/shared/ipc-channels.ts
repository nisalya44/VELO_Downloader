/** Single source of truth for IPC channel names. Only these channels exist. */
export const IpcChannels = {
  appGetInfo: 'app:get-info',
  securityGetReport: 'security:get-report',
  layoutSetPageBounds: 'layout:set-page-bounds',
  layoutGetPageBounds: 'layout:get-page-bounds'
} as const

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]