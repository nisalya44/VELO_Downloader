import { jsRuntimeArguments, type ResolvedJsRuntime } from './binaries.ts'

/**
 * Pure helpers for driving yt-dlp: building command lines, reading its progress
 * output and turning its errors into plain-language messages.
 *
 * Safety rules enforced here:
 * - Arguments are always passed as an array (never through a shell).
 * - The page URL always follows a "--" separator so it can never be read as an option.
 * - DRM bypass flags (for example --allow-unplayable-formats) are never produced.
 */

export type DownloadMode = 'video' | 'audio'

export interface DownloadPlan {
  mode: DownloadMode
  /** Extension of the file VELO expects to publish. */
  extension: 'mp4' | 'm4a' | 'mp3'
  /** Highest video height to accept, or null for the best available. */
  maxHeight: number | null
}

export const PROGRESS_PREFIX = 'VELO_DL'
export const POSTPROCESS_PREFIX = 'VELO_PP'
/** Base name of every file yt-dlp writes into a job's private work directory. */
export const OUTPUT_BASENAME = 'media'

const AUDIO_EXTENSIONS = new Set(['m4a', 'mp3'])

/**
 * Derives what to do from the two renderer-safe fields already stored on a record.
 * Audio containers mean audio-only. A "1080p" style resolution is a height cap.
 * No new database column is needed.
 */
export function planFromRecord(record: { container: string | null; resolution: string | null }): DownloadPlan {
  const container = (record.container ?? '').toLowerCase()
  if (AUDIO_EXTENSIONS.has(container)) {
    return { mode: 'audio', extension: container as 'm4a' | 'mp3', maxHeight: null }
  }
  const match = /^(\d{3,4})p$/.exec(record.resolution ?? '')
  const height = match ? Number(match[1]) : null
  return { mode: 'video', extension: 'mp4', maxHeight: height !== null && height >= 100 ? height : null }
}

/** yt-dlp format selector for a plan. "?" lets formats with unknown height through. */
export function formatSelector(plan: DownloadPlan): string {
  if (plan.mode === 'audio') return 'ba[ext=m4a]/ba/b'
  if (plan.maxHeight === null) return 'bv*+ba/b'
  const cap = `[height<=?${plan.maxHeight}]`
  return `bv*${cap}+ba/b${cap}/bv*+ba/b`
}

export interface CommonArgumentOptions {
  cacheDir: string
  jsRuntime: ResolvedJsRuntime | null
  ffmpegPath: string | null
  /** Page that embeds the video. Sent as the Referer so embed-restricted videos work. */
  referer?: string | null
  /** Read the whole playlist (or YouTube Mix) the address points to, not just the one video. */
  playlist?: boolean
}

/** A YouTube Mix never ends, so only the first part of a playlist is read. */
export const PLAYLIST_READ_LIMIT = 100

const REFERER_PARAM = 'velo_referer'

/**
 * Stores the embedding page inside the source URL's fragment ("#velo_referer=..."). A
 * fragment is never sent to a server, and this keeps the Referer with the download
 * (including after a restart) without a new database column.
 */
export function withReferer(url: string, referer: string | null): string {
  if (referer === null) return url
  try {
    const parsed = new URL(url)
    parsed.hash = `${REFERER_PARAM}=${encodeURIComponent(referer)}`
    return parsed.toString()
  } catch {
    return url
  }
}

export function splitReferer(sourceUrl: string): { url: string; referer: string | null } {
  try {
    const parsed = new URL(sourceUrl)
    const stored = new URLSearchParams(parsed.hash.replace(/^#/, '')).get(REFERER_PARAM)
    parsed.hash = ''
    let referer: string | null = null
    if (stored) {
      const candidate = new URL(stored)
      if ((candidate.protocol === 'http:' || candidate.protocol === 'https:') && !candidate.username && !candidate.password) {
        referer = candidate.toString()
      }
    }
    return { url: parsed.toString(), referer }
  } catch {
    return { url: sourceUrl, referer: null }
  }
}

function commonArguments(options: CommonArgumentOptions): string[] {
  const args = [
    '--ignore-config',
    ...(options.playlist ? ['--yes-playlist', '--playlist-end', String(PLAYLIST_READ_LIMIT)] : ['--no-playlist']),
    '--color',
    'never',
    '--encoding',
    'utf-8',
    '--socket-timeout',
    '30',
    '--cache-dir',
    options.cacheDir,
    ...jsRuntimeArguments(options.jsRuntime)
  ]
  if (options.ffmpegPath !== null) args.push('--ffmpeg-location', options.ffmpegPath)
  if (options.referer) {
    args.push('--referer', options.referer)
    // Some CDNs also check Origin. It is the same page the Referer already names.
    try {
      args.push('--add-headers', `Origin:${new URL(options.referer).origin}`)
    } catch {
      // not a URL: the Referer alone is used
    }
  }
  return args
}

export interface DownloadArgumentOptions extends CommonArgumentOptions {
  plan: DownloadPlan
  url: string
  workDir: string
}

export function buildDownloadArguments(options: DownloadArgumentOptions): string[] {
  const { plan } = options
  const args = [
    ...commonArguments(options),
    '--newline',
    '--no-mtime',
    '--retries',
    '10',
    '--fragment-retries',
    '10',
    '--concurrent-fragments',
    '4',
    '-f',
    formatSelector(plan),
    '--progress-template',
    `download:${PROGRESS_PREFIX}|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.filename)s`,
    '--progress-template',
    `postprocess:${POSTPROCESS_PREFIX}|%(progress.status)s|%(progress.postprocessor)s`,
    '-P',
    options.workDir,
    '-o',
    `${OUTPUT_BASENAME}.%(ext)s`
  ]

  if (plan.mode === 'audio') {
    args.push('-x', '--audio-format', plan.extension, '--audio-quality', '0')
  } else {
    // Prefer the highest resolution, then H.264/AAC so the result plays everywhere without re-encoding.
    args.push('-S', 'res,vcodec:h264,acodec:aac', '--merge-output-format', 'mp4')
  }

  args.push('--', options.url)
  return args
}

export interface ProbeArgumentOptions extends CommonArgumentOptions {
  url: string
}

/** Downloads only the captions, converted to SRT, as "media.<language>.srt". */
export function buildCaptionArguments(
  options: CommonArgumentOptions & { url: string; languages: string[]; workDir: string }
): string[] {
  return [
    ...commonArguments(options),
    '--skip-download',
    // YouTube answers quick repeated caption requests with HTTP 429.
    '--sleep-subtitles',
    '3',
    '--sleep-requests',
    '1',
    '--retries',
    '3',
    '--extractor-retries',
    '2',
    '--retry-sleep',
    'http:exp=2:30',
    '--retry-sleep',
    'extractor:exp=2:30',
    '--write-subs',
    '--write-auto-subs',
    '--sub-langs',
    options.languages.join(','),
    '--sub-format',
    'srt/vtt/best',
    '--convert-subs',
    'srt',
    '-P',
    options.workDir,
    '-o',
    `${OUTPUT_BASENAME}.%(ext)s`,
    '--',
    options.url
  ]
}

/** Saves only the video's own picture as "media.jpg". Used when the page listed no usable picture. */
export function buildThumbnailArguments(options: CommonArgumentOptions & { url: string; workDir: string }): string[] {
  return [
    ...commonArguments({ ...options, playlist: false }),
    '--skip-download',
    '--write-thumbnail',
    '--convert-thumbnails',
    'jpg',
    '-P',
    options.workDir,
    '-o',
    `${OUTPUT_BASENAME}.%(ext)s`,
    '--',
    options.url
  ]
}

/** Metadata-only run. --flat-playlist keeps playlist inspection fast. */
export function buildProbeArguments(options: ProbeArgumentOptions): string[] {
  return [
    ...commonArguments(options),
    '--flat-playlist',
    '--skip-download',
    '--no-warnings',
    '-J',
    '--',
    options.url
  ]
}

// ------------------------------------------------------------------ progress

export interface DownloadProgressEvent {
  kind: 'download'
  status: string
  downloadedBytes: number | null
  totalBytes: number | null
  totalBytesEstimate: number | null
  speed: number | null
  eta: number | null
  filename: string
}

export interface PostprocessEvent {
  kind: 'postprocess'
  status: string
  postprocessor: string
}

export type YtDlpEvent = DownloadProgressEvent | PostprocessEvent

function parseNumber(value: string | undefined): number | null {
  if (value === undefined) return null
  const trimmed = value.trim()
  if (trimmed === '' || trimmed === 'NA' || trimmed === 'None') return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

/** Parses one stdout line. Returns null for any line that is not a VELO progress record. */
export function parseProgressLine(line: string): YtDlpEvent | null {
  if (line.startsWith(`${PROGRESS_PREFIX}|`)) {
    const parts = line.split('|')
    if (parts.length < 8) return null
    return {
      kind: 'download',
      status: parts[1] ?? '',
      downloadedBytes: parseNumber(parts[2]),
      totalBytes: parseNumber(parts[3]),
      totalBytesEstimate: parseNumber(parts[4]),
      speed: parseNumber(parts[5]),
      eta: parseNumber(parts[6]),
      filename: parts.slice(7).join('|')
    }
  }
  if (line.startsWith(`${POSTPROCESS_PREFIX}|`)) {
    const parts = line.split('|')
    if (parts.length < 3) return null
    return { kind: 'postprocess', status: parts[1] ?? '', postprocessor: parts.slice(2).join('|') }
  }
  return null
}

/** Post-processors that mean "the download is over and ffmpeg is producing the final file". */
export function isFinalizingPostprocessor(name: string): boolean {
  return /Merger|ExtractAudio|Remuxer|Convertor|Fixup/i.test(name)
}

export interface ProgressSnapshot {
  receivedBytes: number
  totalBytes: number | null
  speedBytesPerSec: number | null
  etaSeconds: number | null
}

/**
 * yt-dlp downloads video and audio as separate files, each reporting its own
 * byte counts. This combines them into one figure for the download row.
 */
export class ProgressAggregator {
  private readonly files = new Map<string, { downloaded: number; total: number | null }>()
  private readonly estimatedTotal: number | null
  private lastSpeed: number | null = null
  private lastReceived = 0

  constructor(estimatedTotal: number | null) {
    this.estimatedTotal = estimatedTotal !== null && estimatedTotal > 0 ? estimatedTotal : null
  }

  update(event: DownloadProgressEvent): ProgressSnapshot {
    const fileTotal = event.totalBytes ?? event.totalBytesEstimate
    const previous = this.files.get(event.filename)
    let downloaded = event.downloadedBytes ?? previous?.downloaded ?? 0
    if (event.status === 'finished' && fileTotal !== null) downloaded = Math.max(downloaded, fileTotal)
    this.files.set(event.filename, { downloaded, total: fileTotal ?? previous?.total ?? null })

    if (event.speed !== null) this.lastSpeed = event.speed
    return this.snapshot(event.eta)
  }

  snapshot(reportedEta: number | null = null): ProgressSnapshot {
    let received = 0
    let seenTotals = 0
    for (const entry of this.files.values()) {
      received += entry.downloaded
      seenTotals += entry.total ?? entry.downloaded
    }
    received = Math.max(received, this.lastReceived)
    this.lastReceived = received

    const known = Math.max(this.estimatedTotal ?? 0, seenTotals)
    const totalBytes = known > 0 ? Math.max(known, received) : null

    let etaSeconds: number | null = reportedEta
    if (totalBytes !== null && this.lastSpeed !== null && this.lastSpeed > 0) {
      etaSeconds = Math.max(0, (totalBytes - received) / this.lastSpeed)
    }
    return {
      receivedBytes: Math.round(received),
      totalBytes: totalBytes === null ? null : Math.round(totalBytes),
      speedBytesPerSec: this.lastSpeed,
      etaSeconds
    }
  }
}

/** Splits a byte stream into lines without losing text that spans chunks. */
export class LineSplitter {
  private buffer = ''

  push(chunk: string): string[] {
    this.buffer += chunk
    const lines = this.buffer.split(/\r\n|\n|\r/)
    this.buffer = lines.pop() ?? ''
    return lines
  }

  flush(): string[] {
    const rest = this.buffer
    this.buffer = ''
    return rest === '' ? [] : [rest]
  }
}

// -------------------------------------------------------------------- errors

export const UNSUPPORTED_URL_MESSAGE =
  'No downloadable video was found on this page. If the video is only visible after you sign in, VELO cannot see it.'

export const ENGINE_MISSING_MESSAGE =
  'The extraction engine (yt-dlp) is not installed. Run "npm run fetch-binaries" in the VELO folder, then restart VELO.'

/**
 * Turns raw yt-dlp output into a short message a person can act on.
 * Anything left over has URLs removed by DownloadManager before it is shown.
 */
export function friendlyYtDlpError(output: string): string {
  const text = output.trim()
  const rules: Array<[RegExp, string]> = [
    [/ffmpeg.*(not found|not installed)|ffprobe.*(not found|not installed)|Postprocessing: ffmpeg/i,
      'FFmpeg was not found. Run "npm run fetch-binaries" to install it, then try again.'],
    [/\bDRM\b/i, 'This video is DRM protected. VELO does not bypass DRM, so it cannot be downloaded.'],
    [/confirm you.?re not a bot|Sign in to confirm/i,
      'The site asked to confirm you are not a bot. Wait a while, try again, or switch networks.'],
    [/Private video|members[- ]only|Join this channel|requires? (a )?(login|sign[- ]?in)|login required/i,
      'This video needs a login or membership, which VELO does not use.'],
    [/age[- ]restricted|confirm your age/i, 'This video is age-restricted and needs a signed-in account.'],
    [/Unsupported URL/i, UNSUPPORTED_URL_MESSAGE],
    [/(Video|This video) (is )?(unavailable|not available)|has been removed|removed by the uploader|account .* terminated/i,
      'This video is unavailable. It may have been removed or made private.'],
    [/not available in your country|geo[- ]?(restrict|block)/i, 'This video is not available in your country.'],
    [/HTTP Error 429|Too Many Requests/i, 'The site is rate-limiting requests. Wait a while and try again.'],
    [/No supported JavaScript runtime|JS challenge|n challenge|Signature solving failed|EJS/i,
      'YouTube needs a JavaScript runtime that was not found. Run "npm run fetch-binaries" to install Deno, then try again.'],
    [/live event will begin|is upcoming|premieres in/i, 'This video has not started yet.'],
    [/Requested format is not available/i, 'The selected quality is not available. Check the link again and pick another quality.'],
    [/Unable to download|Temporary failure|getaddrinfo|Connection (reset|refused|timed out)|timed out|Network is unreachable/i,
      'The connection failed. Check your internet connection and try again.'],
    [/yt-dlp -U|update yt-dlp|please report this issue/i,
      'The site changed and the extraction engine is out of date. Run "npm run fetch-binaries" to update it, then retry.']
  ]
  for (const [pattern, message] of rules) {
    if (pattern.test(text)) return message
  }

  const errorLines = text.split(/\r?\n/).filter((line) => /^ERROR:/i.test(line.trim()))
  const last = errorLines.at(-1) ?? text.split(/\r?\n/).filter((line) => line.trim() !== '').at(-1)
  if (!last) return 'The extraction engine stopped without an error message.'
  return last.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/i, '').trim().slice(0, 240) || 'The download failed.'
}
