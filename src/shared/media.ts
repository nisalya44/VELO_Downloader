/**
 * Public media-detection contracts.
 * Raw media URLs must remain in the main process.
 */

export type MediaKind = 'video' | 'audio' | 'unknown'

export type MediaDetectionSource =
  | 'html5'
  | 'network'
  | 'hls'
  | 'dash'
  | 'site-extractor'

export type MediaProtection =
  | 'unknown'
  | 'drm-protected'

export interface MediaCandidateSummary {
  id: string
  tabId: string
  kind: MediaKind
  source: MediaDetectionSource
  title: string | null
  mimeType: string | null
  container: string | null
  width: number | null
  height: number | null
  durationSeconds: number | null
  sizeBytes: number | null
  protection: MediaProtection
  detectedAt: number
  /** Set when this looks like an advertisement. */
  isAd?: boolean
}

export interface EmbeddedStreamingActivitySummary {
  provider: 'youtube'
  kind: 'embedded-streaming'
}

export interface MediaDetectionSnapshot {
  /** Sanitized activity summaries. Contains no URLs or frame identifiers. */
  streamingActivities?: EmbeddedStreamingActivitySummary[]
  tabId: string
  generation: number
  revision: number
  candidates: MediaCandidateSummary[]
}