import { session, type Session } from 'electron'
import type { MediaCandidateInput } from '../media/MediaDetectionCoordinator'
import { isCaptionFileUrl } from '../extractor/captions.ts'
import { toChromiumUserAgent } from './userAgent.ts'
import {
  parseEmbeddedStreamingActivityRequest,
  parseNetworkMediaRequest,
  parseNetworkMediaResponse
} from '../media/NetworkMediaDetector'
import type { EmbeddedStreamingActivityInput } from '../media/NetworkMediaDetector'

/** Websites live in their own persistent session, separate from VELO's own UI session. */
export const BROWSER_PARTITION = 'persist:velo-browser'

/**
 * Incognito windows share one in-memory session (no "persist:" prefix, so nothing is written to
 * disk). Its cookies, cache and site data are wiped when the last incognito window closes.
 */
export const INCOGNITO_PARTITION = 'velo-incognito'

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
  /** The page asked for a caption file. */
  onCaptionRequest(url: string, webContentsId: number | null): void
  /** True when VELO itself started this download (it must then be allowed to proceed). */
  claimDownload?(item: Electron.DownloadItem): boolean
}

/** Configures the website session once: deny-by-default permissions, normal user agent, download interception. */
export function createBrowserSession(hooks: BrowserSessionHooks, partition: string = BROWSER_PARTITION): Session {
  const ses = session.fromPartition(partition)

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

  // Report the plain Chromium user agent (no "Electron/x" or app name). Google refuses to sign users in
  // from a browser that identifies as an embedded app. The UI session is separate and unaffected.
  ses.setUserAgent(toChromiumUserAgent(ses.getUserAgent()))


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

        // Requests made by a web worker (some players load their playlist there) have no frame.
        // They are still this tab's requests, so they are kept with no frame identity.
        if (typeof details.webContentsId === 'number') {
          const requestDetails = {
            url: details.url,
            resourceType: details.resourceType,
            frameId:
              frame && Number.isSafeInteger(frame.processId) && Number.isSafeInteger(frame.routingId)
                ? `${frame.processId}:${frame.routingId}`
                : null
          }

          if (isCaptionFileUrl(details.url)) hooks.onCaptionRequest(details.url, details.webContentsId)

          const candidate = parseNetworkMediaRequest(requestDetails)

          if (candidate) {
            hooks.onMediaRequest(candidate, details.webContentsId)
          }

          // Recognize embedded YouTube activity separately from downloadable media.
          const streamingActivity =
            requestDetails.frameId === null
              ? null
              : parseEmbeddedStreamingActivityRequest(requestDetails)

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

  /**
   * Second read-only pass: spot HLS/DASH playlists by their Content-Type. Only that one response
   * header is read; nothing is changed, so the page keeps working exactly as before.
   */
  const loggedMedia = new Set<string>()
  ses.webRequest.onHeadersReceived(
    { urls: ['http://*/*', 'https://*/*'] },
    (details, callback) => {
      try {
        if (typeof details.webContentsId === 'number' && details.responseHeaders) {
          const key = Object.keys(details.responseHeaders).find((name) => name.toLowerCase() === 'content-type')
          const raw = key === undefined ? undefined : details.responseHeaders[key]
          const contentType = Array.isArray(raw) ? raw[0] : raw
          const frame = details.frame
          const candidate = parseNetworkMediaResponse({
            url: details.url,
            resourceType: details.resourceType,
            contentType,
            frameId:
              frame && Number.isSafeInteger(frame.processId) && Number.isSafeInteger(frame.routingId)
                ? `${frame.processId}:${frame.routingId}`
                : null
          })
          if (candidate) hooks.onMediaRequest(candidate, details.webContentsId)
          // Troubleshooting aid: note media-looking responses (address without query, type only).
          if (/^(video|audio)\/|mpegurl|dash\+xml|octet-stream|mp2t/.test(String(contentType ?? '').toLowerCase())) {
            const shown = details.url.split('?')[0]?.slice(0, 140) ?? ''
            if (!loggedMedia.has(shown) && loggedMedia.size < 60) {
              loggedMedia.add(shown)
              console.log(`[velo-media] ${String(contentType)} ${shown}`)
            }
          }
        }
      } catch {
        // Detection must never interrupt a website response.
      }
      callback({})
    }
  )
  // Page-initiated downloads are never saved by Electron's default dialog.
  ses.on('will-download', (event, item, webContents) => {
    if (hooks.claimDownload?.(item)) return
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