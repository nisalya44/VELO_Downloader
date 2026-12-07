import { session, type Session } from 'electron'
import type { MediaCandidateInput } from '../media/MediaDetectionCoordinator'
import {
  parseEmbeddedStreamingActivityRequest,
  parseNetworkMediaRequest
} from '../media/NetworkMediaDetector'
import type { EmbeddedStreamingActivityInput } from '../media/NetworkMediaDetector'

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
  onMediaRequest(candidate: MediaCandidateInput, webContentsId: number | null): void
  onStreamingActivity(activity: EmbeddedStreamingActivityInput, webContentsId: number | null): void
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

  // Keep Electron's actual default User-Agent; do not disguise the embedded browser.


  /**
   * Read-only observation of recognizable media requests from every frame.
   *
   * No request headers, cookies, request bodies or response bodies are read.
   * The callback always allows the original request to continue.
   */
  ses.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*'] },
    (details, callback) => {
      try {
        const frame = details.frame

        if (
          frame &&
          typeof details.webContentsId === 'number' &&
          Number.isSafeInteger(frame.processId) &&
          Number.isSafeInteger(frame.routingId)
        ) {
          const requestDetails = {
            url: details.url,
            resourceType: details.resourceType,
            frameId: `${frame.processId}:${frame.routingId}`
          }

          const candidate = parseNetworkMediaRequest(requestDetails)

          if (candidate) {
            hooks.onMediaRequest(candidate, details.webContentsId)
          }

          // Recognize embedded YouTube activity separately from downloadable media.
          const streamingActivity =
            parseEmbeddedStreamingActivityRequest(requestDetails)

          if (streamingActivity) {
            hooks.onStreamingActivity(
              streamingActivity,
              details.webContentsId
            )
          }
        }
      } catch {
        // Detection must never interrupt a website request.
      }

      callback({})
    }
  )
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