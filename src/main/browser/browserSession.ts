import { session, type Session } from 'electron'
import { cleanUserAgent } from './browserRules'

/** Websites live in their own persistent session, separate from VELO's own UI session. */
export const BROWSER_PARTITION = 'persist:velo-browser'

/**
 * A download that a web page tried to start by itself. Phase 3 refuses it; Phase 5 hands
 * this to the download manager, which owns the recoverable download journal.
 */
export interface InterceptedDownload {
  url: string
  pageUrl: string
  fileName: string
  mimeType: string
  /** 0 when the server did not say. */
  totalBytes: number
}

export interface BrowserSessionHooks {
  onDownloadIntercepted(info: InterceptedDownload, webContentsId: number | null): void
}

/** Configures the website session once: deny-by-default permissions, normal user agent, download interception. */
export function createBrowserSession(hooks: BrowserSessionHooks): Session {
  const ses = session.fromPartition(BROWSER_PARTITION)

  // Websites get no camera, microphone, location, notifications, devices or clipboard access.
  const isHttpOrHttps = (rawUrl: string | undefined): boolean => {
    if (!rawUrl) return false
    try {
      const protocol = new URL(rawUrl).protocol
      return protocol === 'http:' || protocol === 'https:'
    } catch {
      return false
    }
  }

  // Fullscreen is the only website permission allowed.
  // All other permissions remain denied.
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const requestingUrl = details.requestingUrl || contents.getURL()

    const allowed =
      !contents.isDestroyed() &&
      permission === 'fullscreen' &&
      isHttpOrHttps(requestingUrl)

    callback(allowed)
  })

  ses.setPermissionCheckHandler((contents, permission, requestingOrigin) => {
    const liveContents = contents === null || !contents.isDestroyed()

    return (
      liveContents &&
      permission === 'fullscreen' &&
      isHttpOrHttps(requestingOrigin)
    )
  })

  ses.setDevicePermissionHandler(() => false)

  // Many sites misbehave when they see "Electron" in the user agent.
  ses.setUserAgent(cleanUserAgent(ses.getUserAgent()))

  // Page-initiated downloads are never saved by Electron's default dialog.
  ses.on('will-download', (event, item, webContents) => {
    event.preventDefault()
    hooks.onDownloadIntercepted(
      {
        url: item.getURL(),
        pageUrl: webContents.isDestroyed() ? '' : webContents.getURL(),
        fileName: item.getFilename(),
        mimeType: item.getMimeType(),
        totalBytes: item.getTotalBytes()
      },
      webContents.isDestroyed() ? null : webContents.id
    )
  })

  return ses
}