import { randomUUID } from 'node:crypto'
import type { MediaDetectionCoordinator } from '../media/MediaDetectionCoordinator.ts'
import { sanitizeDownloadFileName } from './DownloadFileManager.ts'
import type { DownloadRecord } from './DownloadTypes.ts'

export const DIRECT_MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  'mp4', 'm4v', 'mov', 'webm', 'ogv', 'avi',
  'mp3', 'm4a', 'aac', 'wav', 'oga', 'ogg', 'opus', 'flac'
])

export interface CreateMediaDownloadRecordOptions {
  now?: () => number
  createId?: () => string
}

/**
 * Converts one current, main-process-owned media candidate into a download record.
 * Only direct network media files are accepted. Manifests, blob URLs and
 * candidates explicitly marked DRM-protected are never queued.
 */
export function createMediaDownloadRecord(
  mediaDetection: MediaDetectionCoordinator,
  tabId: string,
  candidateId: string,
  options: CreateMediaDownloadRecordOptions = {}
): DownloadRecord {
  const snapshot = mediaDetection.getSnapshot(tabId)
  if (!snapshot) throw new Error('This browser tab is no longer available.')

  const candidate = snapshot.candidates.find((entry) => entry.id === candidateId)
  if (!candidate) throw new Error('This media candidate is no longer available. Refresh media detection and try again.')

  if (candidate.protection === 'drm-protected') {
    throw new Error('Protected media cannot be downloaded.')
  }

  if ((candidate.source !== 'network' && candidate.source !== 'html5') || candidate.kind === 'unknown') {
    throw new Error('Only directly detected HTTP(S) media files are supported. Streaming manifests and browser blob URLs are not downloadable.')
  }

  const sourceUrl = mediaDetection.getSourceUrlForMainProcess(
    tabId,
    snapshot.generation,
    candidateId
  )
  if (!sourceUrl) throw new Error('The media source is no longer available. Refresh media detection and try again.')

  let parsed: URL
  try {
    parsed = new URL(sourceUrl)
  } catch {
    throw new Error('The media source URL is invalid.')
  }

  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.hostname === '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    throw new Error('Only credential-free HTTP and HTTPS media URLs can be downloaded.')
  }

  const rawExtension = parsed.pathname.slice(parsed.pathname.lastIndexOf('.') + 1)
  const extension = rawExtension.toLowerCase()
  if (!DIRECT_MEDIA_EXTENSIONS.has(extension)) {
    throw new Error('This is not a supported direct media file. HLS and DASH manifests are not downloaded.')
  }

  const encodedName = parsed.pathname.slice(parsed.pathname.lastIndexOf('/') + 1)
  let pathName = encodedName
  try {
    pathName = decodeURIComponent(encodedName)
  } catch {
    // Keep the encoded leaf name; the filename sanitizer removes unsafe characters.
  }

  if (!pathName || pathName === '.' || pathName === '..') {
    pathName = candidate.kind === 'audio' ? `audio.${extension}` : `video.${extension}`
  }
  if (!pathName.toLowerCase().endsWith(`.${extension}`)) {
    pathName = `${pathName}.${extension}`
  }

  const now = options.now ?? Date.now
  const createdAt = now()
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) {
    throw new Error('The download creation time is invalid.')
  }

  const createId = options.createId ?? randomUUID
  const id = createId()
  if (typeof id !== 'string' || id.trim() === '' || id.length > 128) {
    throw new Error('Unable to create a valid download ID.')
  }

  return {
    id,
    sourceUrl,
    fileName: sanitizeDownloadFileName(pathName),
    filePath: null,
    partialPath: null,
    thumbnailUrl: null,
    resolution: candidate.height === null ? null : `${candidate.height}p`,
    container: extension,
    totalBytes: candidate.sizeBytes,
    receivedBytes: 0,
    etag: null,
    lastModified: null,
    acceptRanges: null,
    status: 'queued',
    errorMessage: null,
    createdAt,
    updatedAt: createdAt,
    completedAt: null
  }
}
