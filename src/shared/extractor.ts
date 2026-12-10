import type { DownloadItemView } from './downloads'

/**
 * Contracts for the universal extraction engine (yt-dlp + FFmpeg).
 * The renderer only ever sees sanitized, URL-free summaries. Source URLs stay
 * in the main process and are referenced by a short-lived probe ID.
 */

export type ExtractorOptionKind = 'video' | 'audio'

export interface ExtractorQualityOption {
  /** Opaque ID such as "v-1080", "v-best", "a-m4a" or "a-mp3". */
  id: string
  kind: ExtractorOptionKind
  label: string
  /** Short secondary text such as "MP4 - about 120 MB". Null when nothing real is known. */
  detail: string | null
  height: number | null
  estimatedBytes: number | null
}

export interface ExtractorCaptionOption {
  /** Opaque ID such as "c-0". */
  id: string
  label: string
}

export interface ExtractorPlaylistEntry {
  /** Opaque ID such as "e-0". */
  id: string
  title: string
  durationSeconds: number | null
}

export interface ExtractorThumbnailOption {
  /** Opaque ID such as "t-0". */
  id: string
  label: string
}

/** Where a result came from: the video playing on the page, an embedded player, the page, or a typed link. */
export type ExtractorOrigin = 'detected' | 'embedded' | 'page' | 'link'

export interface ExtractorProbeView {
  probeId: string
  origin: ExtractorOrigin
  kind: 'video' | 'playlist'
  title: string
  site: string | null
  uploader: string | null
  durationSeconds: number | null
  /** A data: image URI (the UI's CSP only needs to trust embedded images), or null. */
  thumbnailUrl: string | null
  /** 1 for a single video; the number of queued-able videos for a playlist. */
  entryCount: number
  /** Set when the playlist has more items than VELO lists. */
  totalCount?: number
  options: ExtractorQualityOption[]
  /** Captions that can be saved with a video download. */
  captions: ExtractorCaptionOption[]
  /** Picture sizes that can be saved alone, or empty when the site offers none. */
  thumbnails: ExtractorThumbnailOption[]
  /** The tracks of a playlist, so each can be picked. Empty for a single video. */
  entries: ExtractorPlaylistEntry[]
  /** Set when this looks like an advertisement. Ads are listed apart. */
  isAd?: boolean
}

export interface ExtractorStatus {
  available: boolean
  ytDlpVersion: string | null
  ffmpegAvailable: boolean
  /** Human label of the JavaScript runtime used for YouTube, or null when none was found. */
  jsRuntime: string | null
  /** Plain-language explanation when something is missing. */
  message: string | null
}

export interface ExtractorAddRequest {
  probeId: string
  optionId: string
  /** Captions to save beside the video. Ignored for audio downloads. */
  captionIds?: string[]
  /** For a playlist: only these tracks. Leave out to take every track. */
  entryIds?: string[]
  /**
   * Merge the site's thumbnail into the finished file as its cover picture. Defaults to true.
   * Turn it off to keep the file exactly as downloaded (the picture on the download card still shows).
   */
  embedThumbnail?: boolean
  /** Hold the download and start it at this time (epoch ms, local clock). Leave out to start right away. */
  startAt?: number
}

/** Restricted extraction surface exposed to the trusted VELO renderer. */
export interface ExtractorApi {
  getStatus(): Promise<ExtractorStatus>
  /**
   * Inspect the page currently open in a browser tab. The URL is read by the main process.
   * Returns every video found (the playing video, embedded players, the page), longest first.
   */
  probeTab(tabId: string): Promise<ExtractorProbeView[]>
  /**
   * Find every audio the tab can offer: audio files the page loaded, and the sound track of each
   * video. Every result carries audio-only options.
   */
  probeTabAudio(tabId: string): Promise<ExtractorProbeView[]>
  /** Inspect a link the person typed or pasted into the trusted VELO UI. */
  probeUrl(url: string): Promise<ExtractorProbeView>
  addFromProbe(input: ExtractorAddRequest): Promise<DownloadItemView[]>
}
