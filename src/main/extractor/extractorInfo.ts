import type { ExtractorQualityOption } from '@shared/extractor'
import { siteCaptions, type CaptionTrack } from './captions.ts'
import { thumbnailOptions, type ThumbnailOption } from './thumbnails.ts'

/**
 * Turns yt-dlp's "-J" JSON into a small, validated structure.
 * yt-dlp output is untrusted input: every field is type-checked before use.
 */

export interface ProbeFormat {
  hasVideo: boolean
  hasAudio: boolean
  height: number | null
  sizeBytes: number | null
}

export interface PlaylistEntry {
  id: string | null
  url: string
  title: string | null
  durationSeconds: number | null
  thumbnails?: ThumbnailOption[]
}

export interface VideoProbe {
  kind: 'video'
  id: string | null
  title: string
  webpageUrl: string | null
  site: string | null
  uploader: string | null
  durationSeconds: number | null
  thumbnailCandidates: string[]
  formats: ProbeFormat[]
  captions?: CaptionTrack[]
  /** Every picture size the site offers, largest first. */
  thumbnails?: ThumbnailOption[]
}

export interface PlaylistProbe {
  kind: 'playlist'
  title: string
  site: string | null
  uploader: string | null
  entries: PlaylistEntry[]
  /** How many items the playlist really has, when more than we list. */
  totalCount?: number
}

export type NormalizedProbe = VideoProbe | PlaylistProbe

export const MAX_PLAYLIST_ENTRIES = 200
const MAX_HEIGHT_OPTIONS = 8

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function httpUrl(value: unknown): string | null {
  const candidate = text(value)
  if (candidate === null) return null
  try {
    const parsed = new URL(candidate)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) return null
    return parsed.toString()
  } catch {
    return null
  }
}

export class ProbeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProbeError'
  }
}

function normalizeFormat(value: unknown): ProbeFormat | null {
  const raw = record(value)
  if (raw === null) return null
  // Storyboards and similar helper tracks are not playable media.
  if (raw.ext === 'mhtml' || raw.protocol === 'mhtml') return null
  if (raw.has_drm === true) return null

  const vcodec = text(raw.vcodec)
  const acodec = text(raw.acodec)
  const videoExtension = text(raw.video_ext)
  const audioExtension = text(raw.audio_ext)
  const height = positive(raw.height)
  // Codecs are authoritative when known. Simple sites often report none, so fall back to
  // yt-dlp's video_ext / audio_ext ("none" means that stream type is absent), then height.
  const hasVideo =
    vcodec !== null ? vcodec !== 'none'
      : videoExtension !== null ? videoExtension !== 'none'
        : height !== null
  const hasAudio =
    acodec !== null ? acodec !== 'none'
      : audioExtension !== null ? audioExtension !== 'none'
        : false
  if (!hasVideo && !hasAudio) return null

  return {
    hasVideo,
    hasAudio,
    height: height === null ? null : Math.round(height),
    sizeBytes: positive(raw.filesize) ?? positive(raw.filesize_approx)
  }
}

function normalizeThumbnails(raw: Record<string, unknown>): string[] {
  const candidates: Array<{ url: string; width: number }> = []
  if (Array.isArray(raw.thumbnails)) {
    for (const entry of raw.thumbnails) {
      const item = record(entry)
      const url = item ? httpUrl(item.url) : null
      if (item && url) candidates.push({ url, width: positive(item.width) ?? 0 })
    }
  }
  // Prefer a modest size (small data URI, still sharp in the UI); known widths first.
  const sized = candidates.filter((entry) => entry.width >= 240 && entry.width <= 800)
    .sort((a, b) => a.width - b.width)
  const rest = candidates.filter((entry) => entry.width === 0)
  const urls = [...sized.map((entry) => entry.url), ...rest.map((entry) => entry.url)]
  const main = httpUrl(raw.thumbnail)
  if (main !== null) urls.push(main)
  return [...new Set(urls)].slice(0, 4)
}

/** Validates "-J" output for a single video or a flat playlist. */
export function normalizeProbe(json: unknown, requestedUrl: string): NormalizedProbe {
  const raw = record(json)
  if (raw === null) throw new ProbeError('The extraction engine returned an unreadable result.')

  const site = text(raw.extractor_key) ?? text(raw.extractor)
  const uploader = text(raw.uploader) ?? text(raw.channel)

  if (raw._type === 'playlist' || Array.isArray(raw.entries)) {
    const entries: PlaylistEntry[] = []
    let usable = 0
    for (const entry of Array.isArray(raw.entries) ? raw.entries : []) {
      const item = record(entry)
      if (item === null) continue
      const url = httpUrl(item.webpage_url) ?? httpUrl(item.url)
      if (url === null) continue
      usable += 1
      if (entries.length >= MAX_PLAYLIST_ENTRIES) continue
      entries.push({
        id: text(item.id),
        url,
        title: text(item.title),
        durationSeconds: positive(item.duration),
        thumbnails: thumbnailOptions(item)
      })
    }
    if (entries.length === 0) throw new ProbeError('This playlist has no downloadable videos.')
    return {
      kind: 'playlist',
      title: text(raw.title) ?? 'Playlist',
      site,
      uploader,
      entries,
      ...(usable > entries.length ? { totalCount: usable } : {})
    }
  }

  const liveStatus = text(raw.live_status)
  if (raw.is_live === true || liveStatus === 'is_live' || liveStatus === 'is_upcoming') {
    throw new ProbeError('Live streams and upcoming premieres are not supported yet.')
  }

  const formats: ProbeFormat[] = []
  if (Array.isArray(raw.formats)) {
    for (const entry of raw.formats) {
      const format = normalizeFormat(entry)
      if (format) formats.push(format)
    }
  }
  if (formats.length === 0) {
    // Single-file sources may expose no "formats" list; fall back to the top-level fields.
    const fallback = normalizeFormat(raw)
    if (fallback) formats.push(fallback)
  }
  if (formats.length === 0) {
    throw new ProbeError('No downloadable media was found on this page.')
  }

  return {
    kind: 'video',
    id: text(raw.id),
    title: text(raw.title) ?? text(raw.fulltitle) ?? 'Video',
    webpageUrl: httpUrl(raw.webpage_url) ?? httpUrl(requestedUrl),
    site,
    uploader,
    durationSeconds: positive(raw.duration),
    thumbnailCandidates: normalizeThumbnails(raw),
    formats,
    captions: siteCaptions(raw),
    thumbnails: thumbnailOptions(raw)
  }
}

/** Distinct video heights, tallest first. */
export function availableHeights(formats: readonly ProbeFormat[]): number[] {
  const heights = new Set<number>()
  for (const format of formats) {
    if (format.hasVideo && format.height !== null) heights.add(format.height)
  }
  return [...heights].sort((a, b) => b - a)
}

/**
 * Rough download size for "best video up to maxHeight + best audio". Returns null
 * unless the sizes are actually known; nothing is invented.
 */
export function estimateVideoBytes(formats: readonly ProbeFormat[], maxHeight: number | null): number | null {
  const videos = formats.filter(
    (format) => format.hasVideo && (maxHeight === null || format.height === null || format.height <= maxHeight)
  )
  const topHeight = Math.max(0, ...videos.map((format) => format.height ?? 0))
  const video = videos
    .filter((format) => (format.height ?? 0) === topHeight && format.sizeBytes !== null)
    .sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0))[0]
  if (!video || video.sizeBytes === null) return null

  if (video.hasAudio) return video.sizeBytes
  const audio = formats
    .filter((format) => format.hasAudio && !format.hasVideo && format.sizeBytes !== null)
    .sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0))[0]
  return video.sizeBytes + (audio?.sizeBytes ?? 0)
}

export function estimateAudioBytes(formats: readonly ProbeFormat[]): number | null {
  const audio = formats
    .filter((format) => format.hasAudio && !format.hasVideo && format.sizeBytes !== null)
    .sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0))[0]
  return audio?.sizeBytes ?? null
}

function approximate(bytes: number | null): string | null {
  if (bytes === null) return null
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `about ${value.toFixed(digits)} ${units[unit]}`
}

function detail(parts: Array<string | null>): string | null {
  const present = parts.filter((part): part is string => part !== null)
  return present.length > 0 ? present.join(' - ') : null
}

/** Quality choices for one video. Heights that the page really offers, plus audio-only. */
export function buildVideoOptions(probe: VideoProbe): ExtractorQualityOption[] {
  const options: ExtractorQualityOption[] = []
  const heights = availableHeights(probe.formats).slice(0, MAX_HEIGHT_OPTIONS)

  if (heights.length > 0) {
    const best = heights[0] as number
    options.push({
      id: 'v-best',
      kind: 'video',
      label: `Best available (${best}p)`,
      detail: detail(['MP4', approximate(estimateVideoBytes(probe.formats, best))]),
      height: best,
      estimatedBytes: estimateVideoBytes(probe.formats, best)
    })
    for (const height of heights.slice(1)) {
      const bytes = estimateVideoBytes(probe.formats, height)
      options.push({
        id: `v-${height}`,
        kind: 'video',
        label: `${height}p`,
        detail: detail(['MP4', approximate(bytes)]),
        height,
        estimatedBytes: bytes
      })
    }
  } else if (probe.formats.some((format) => format.hasVideo)) {
    // Video without any reported height (common on simple sites): offer the best available.
    options.push({
      id: 'v-best',
      kind: 'video',
      label: 'Best available video',
      detail: detail(['MP4', approximate(estimateVideoBytes(probe.formats, null))]),
      height: null,
      estimatedBytes: estimateVideoBytes(probe.formats, null)
    })
  }

  const audioBytes = estimateAudioBytes(probe.formats)
  options.push(
    {
      id: 'a-m4a',
      kind: 'audio',
      label: 'Audio only (M4A)',
      detail: detail(['AAC', approximate(audioBytes)]),
      height: null,
      estimatedBytes: audioBytes
    },
    {
      id: 'a-mp3',
      kind: 'audio',
      label: 'Audio only (MP3)',
      detail: 'Converted with FFmpeg',
      height: null,
      estimatedBytes: null
    }
  )
  return options
}

/** Heights offered for a playlist. Each item is capped to the chosen height, or to what it has. */
export const PLAYLIST_HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144]

/** Playlist choices: a quality cap for every video, or sound only. */
export function buildPlaylistOptions(): ExtractorQualityOption[] {
  return [
    { id: 'v-best', kind: 'video', label: 'Best available video', detail: 'MP4', height: null, estimatedBytes: null },
    ...PLAYLIST_HEIGHTS.map((height): ExtractorQualityOption => ({
      id: `v-${height}`,
      kind: 'video',
      label: `Up to ${height}p`,
      detail: 'MP4 - a video with less is saved at its best',
      height,
      estimatedBytes: null
    })),
    { id: 'a-m4a', kind: 'audio', label: 'Audio only (M4A)', detail: 'AAC', height: null, estimatedBytes: null },
    { id: 'a-mp3', kind: 'audio', label: 'Audio only (MP3)', detail: 'Converted with FFmpeg', height: null, estimatedBytes: null }
  ]
}
