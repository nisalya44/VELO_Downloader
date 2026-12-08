import type { MediaCandidateInput } from './MediaDetectionCoordinator'

const MAX_URL_LENGTH = 16_384

const MANIFEST_RESOURCE_TYPES = new Set([
  'media',
  'xhr',
  'other',
  'subFrame'
])

const DIRECT_MEDIA_RESOURCE_TYPES = new Set([
  'media',
  'xhr',
  'other',
  'subFrame'
])

const MANIFEST_SOURCES: Record<string, 'hls' | 'dash'> = {
  m3u8: 'hls',
  mpd: 'dash'
}

const DIRECT_MEDIA_KINDS: Record<string, 'video' | 'audio'> = {
  mp4: 'video',
  m4v: 'video',
  mov: 'video',
  webm: 'video',
  ogv: 'video',
  avi: 'video',
  mp3: 'audio',
  m4a: 'audio',
  aac: 'audio',
  wav: 'audio',
  oga: 'audio',
  ogg: 'audio',
  opus: 'audio',
  flac: 'audio'
}

/** Short interface sounds a site plays itself (for example YouTube's search beeps). Not content. */
function isInterfaceSound(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase()
  const isYoutubeSite = host === 'youtube.com' || host.endsWith('.youtube.com')
  return isYoutubeSite && parsed.pathname.startsWith('/s/')
}

export interface NetworkMediaRequestDetails {
  url: unknown
  resourceType: unknown
  frameId?: unknown
}

/**
 * Recognizes direct media files and HLS/DASH manifests.
 *
 * This parser does not determine download eligibility or DRM status.
 * Fragmented transport segments and opaque extensionless requests are
 * deliberately ignored to avoid filling the drawer with individual chunks.
 */
export function parseNetworkMediaRequest(
  value: unknown
): MediaCandidateInput | null {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return null
  }

  const record = value as Record<string, unknown>
  const url = record.url
  const resourceType = record.resourceType
  const frameId = record.frameId ?? null

  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    url !== url.trim() ||
    typeof resourceType !== 'string'
  ) {
    return null
  }

  if (
    frameId !== null &&
    (
      typeof frameId !== 'string' ||
      frameId.length > 64 ||
      !/^\d+:\d+$/.test(frameId)
    )
  ) {
    return null
  }

  let parsed: URL

  try {
    parsed = new URL(url)
  } catch {
    return null
  }

  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.hostname === '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    return null
  }

  const lastSegment = parsed.pathname
    .slice(parsed.pathname.lastIndexOf('/') + 1)
    .toLowerCase()

  const dot = lastSegment.lastIndexOf('.')
  const extension = dot > 0
    ? lastSegment.slice(dot + 1)
    : ''

  // Many sites do not end the path in .m3u8 ("/hls/master.m3u8/token", "?file=a.m3u8").
  const hint = /\.(m3u8|mpd)(?=$|[/?&#;%])/i.exec(parsed.pathname + parsed.search)
  const manifestExtension = MANIFEST_SOURCES[extension] ? extension : (hint?.[1]?.toLowerCase() ?? '')
  const manifestSource = MANIFEST_SOURCES[manifestExtension]

  if (
    manifestSource &&
    MANIFEST_RESOURCE_TYPES.has(resourceType)
  ) {
    return {
      url,
      kind: 'unknown',
      source: manifestSource,
      title: null,
      mimeType: null,
      container: manifestExtension,
      width: null,
      height: null,
      durationSeconds: null,
      sizeBytes: null,
      protection: 'unknown',
      frameId
    }
  }

  const kind = DIRECT_MEDIA_KINDS[extension]

  if (
    !kind ||
    isInterfaceSound(parsed) ||
    !DIRECT_MEDIA_RESOURCE_TYPES.has(resourceType)
  ) {
    return null
  }

  return {
    url,
    kind,
    source: 'network',
    title: null,
    mimeType: null,
    container: extension,
    width: null,
    height: null,
    durationSeconds: null,
    sizeBytes: null,
    protection: 'unknown',
    frameId
  }
}
export interface NetworkMediaResponseDetails extends NetworkMediaRequestDetails {
  /** The response Content-Type header. No other header is read. */
  contentType: unknown
}

/**
 * Recognizes a manifest by what the server says it is, for sites that hide the stream behind
 * an address with no .m3u8/.mpd ("/api/stream?id=5", "/master.txt"). Only the Content-Type is read.
 */
export function parseNetworkMediaResponse(value: unknown): MediaCandidateInput | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const contentType = typeof record.contentType === 'string' ? record.contentType.toLowerCase() : ''
  const source: 'hls' | 'dash' | null = /mpegurl/.test(contentType)
    ? 'hls'
    : /dash\+xml/.test(contentType)
      ? 'dash'
      : null
  if (source === null) return null

  // Reuse the request checks (URL, frame, resource type) with a manifest-shaped extension.
  const base = parseNetworkMediaRequest({ ...record, url: record.url })
  if (base !== null) return base
  const resourceType = record.resourceType
  const url = record.url
  const frameId = record.frameId ?? null
  if (
    typeof url !== 'string' || url.length === 0 || url.length > MAX_URL_LENGTH || url !== url.trim() ||
    typeof resourceType !== 'string' || !MANIFEST_RESOURCE_TYPES.has(resourceType) ||
    (frameId !== null && (typeof frameId !== 'string' || frameId.length > 64 || !/^\d+:\d+$/.test(frameId)))
  ) {
    return null
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.hostname === '' || parsed.username !== '' || parsed.password !== ''
  ) {
    return null
  }
  return {
    url,
    kind: 'unknown',
    source,
    title: null,
    mimeType: null,
    container: source === 'hls' ? 'm3u8' : 'mpd',
    width: null,
    height: null,
    durationSeconds: null,
    sizeBytes: null,
    protection: 'unknown',
    frameId
  }
}

export interface EmbeddedStreamingActivityInput {
  provider: 'youtube'
  /** Internal Electron frame identity only. */
  frameId: string
}

/**
 * Recognizes the observed embedded YouTube playback signature.
 *
 * The URL is parsed transiently and never returned or retained.
 * Query strings, headers, request bodies and response bodies are not stored.
 */
export function parseEmbeddedStreamingActivityRequest(
  value: unknown
): EmbeddedStreamingActivityInput | null {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return null
  }

  const record = value as Record<string, unknown>
  const url = record.url
  const resourceType = record.resourceType
  const frameId = record.frameId

  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    typeof resourceType !== 'string' ||
    !['xhr', 'media', 'other'].includes(resourceType) ||
    typeof frameId !== 'string' ||
    frameId.length > 64 ||
    !/^\d+:\d+$/.test(frameId)
  ) {
    return null
  }

  let parsed: URL

  try {
    parsed = new URL(url)
  } catch {
    return null
  }

  const hostname = parsed.hostname.toLowerCase()

  const trustedVideoHost =
    hostname === 'googlevideo.com' ||
    hostname.endsWith('.googlevideo.com')

  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    !trustedVideoHost ||
    parsed.pathname !== '/videoplayback' ||
    parsed.searchParams.get('source') !== 'youtube' ||
    parsed.searchParams.get('c') !== 'WEB_EMBEDDED_PLAYER'
  ) {
    return null
  }

  return {
    provider: 'youtube',
    frameId
  }
}