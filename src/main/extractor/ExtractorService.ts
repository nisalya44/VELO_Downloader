import { randomUUID } from 'node:crypto'
import type { ExtractorProbeView, ExtractorQualityOption, ExtractorStatus } from '@shared/extractor'
import { sanitizeDownloadFileName } from '../downloads/DownloadFileManager.ts'
import { DIRECT_MEDIA_EXTENSIONS } from '../downloads/createMediaDownloadRecord.ts'
import { withRefererFetch } from '../downloads/fallbackFetch.ts'
import type { DownloadRecord } from '../downloads/DownloadTypes.ts'
import {
  describeJsRuntime,
  extractorEnvironment,
  type ResolvedExtractor
} from './binaries.ts'
import {
  buildPlaylistOptions,
  buildVideoOptions,
  normalizeProbe,
  ProbeError,
  type NormalizedProbe,
  type PlaylistProbe,
  type PlaylistEntry
} from './extractorInfo.ts'
import type { ProbeCandidate, ProbeOrigin } from './embeddedPlayers.ts'
import {
  bestCover,
  imageFormatOf,
  thumbnailLabel,
  withCover,
  withoutCover,
  withThumbnailOnly,
  type ThumbnailOption
} from './thumbnails.ts'
import { mergeCaptions, withCaptions, type CaptionTrack, type PageCaption } from './captions.ts'
import {
  buildProbeArguments,
  ENGINE_MISSING_MESSAGE,
  friendlyYtDlpError,
  UNSUPPORTED_URL_MESSAGE,
  withReferer
} from './ytdlp.ts'
import { runProcess } from './ytdlpProcess.ts'

const PROBE_TTL_MS = 15 * 60 * 1000
// An audio scan can list up to 30 results at once, and each must stay downloadable.
const MAX_STORED_PROBES = 60
const PROBE_TIMEOUT_MS = 90_000
const MAX_THUMBNAIL_BYTES = 250 * 1024
const THUMBNAIL_TIMEOUT_MS = 8000
// List pictures are stored inside every download row, so playlist pictures are kept small.
const MAX_LIST_PREVIEW_BYTES = 120 * 1024
const LIST_PREVIEW_TIMEOUT_MS = 5000
const LIST_PREVIEW_BUDGET_MS = 20_000
const LIST_PREVIEW_CONCURRENCY = 8
const PREVIEW_ATTEMPTS = 5

/** A picture the app can draw. The bytes decide, because many sites label images wrongly or not at all. */
const PREVIEW_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const

const YOUTUBE_SITE = /youtube/i

/** YouTube serves a small picture for every video from its image host, with no request to the site itself. */
function youtubePreviewUrls(site: string | null, id: string | null): string[] {
  if (site === null || !YOUTUBE_SITE.test(site) || id === null || !/^[\w-]{11}$/.test(id)) return []
  return [`https://i.ytimg.com/vi/${id}/mqdefault.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`]
}

/** Sizes closest to a 320 px wide card first; sizes with no stated width last. */
function previewCandidatesFrom(options: readonly ThumbnailOption[]): string[] {
  const distance = (option: ThumbnailOption): number => (option.width === null ? Number.MAX_SAFE_INTEGER : Math.abs(option.width - 320))
  return [...options]
    .filter((option) => option.url.startsWith('https://'))
    .sort((a, b) => distance(a) - distance(b))
    .map((option) => option.url)
}

export interface ExtractorServiceOptions {
  resolve: () => ResolvedExtractor
  cacheDir: string
  /** Injectable for tests. Runs yt-dlp with the given arguments and returns its stdout text. */
  runJson?: (executable: string, args: string[], env: NodeJS.ProcessEnv, signal: AbortSignal) => Promise<string>
  fetch?: typeof fetch
  now?: () => number
  createId?: () => string
}

interface StoredProbe {
  createdAt: number
  /** Private. Never sent to the renderer. */
  requestedUrl: string
  /** Private. The page that embeds this video, if any. */
  referer: string | null
  probe: NormalizedProbe
  thumbnailUrl: string | null
  options: ExtractorQualityOption[]
  /** Set for a plain media file that VELO downloads itself, without the extraction engine. */
  directExtension?: string
}

/** Option ID for saving only the chosen captions. */
export const CAPTIONS_ONLY = 's-only'

export type ProbeMode = 'video' | 'audio'

const AUDIO_FILE_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'wav', 'oga', 'ogg', 'opus', 'flac'])
const NO_AUDIO_MESSAGE =
  'No downloadable audio was found on this page. Start playing it, wait a few seconds, then scan again.'

/** Choices for a plain media file in the audio list. */
function directAudioOptions(extension: string, total: number | null): ExtractorQualityOption[] {
  const convert = (id: 'a-m4a' | 'a-mp3', label: string): ExtractorQualityOption => ({
    id,
    kind: 'audio',
    label,
    detail: 'Converted with FFmpeg',
    height: null,
    estimatedBytes: null
  })
  if (!AUDIO_FILE_EXTENSIONS.has(extension)) {
    // A video file: only its sound track is saved.
    return [convert('a-m4a', 'Audio only (M4A)'), convert('a-mp3', 'Audio only (MP3)')]
  }
  const original: ExtractorQualityOption = {
    id: 'a-direct',
    kind: 'audio',
    label: 'Original audio file',
    detail: `${extension.toUpperCase()}${total !== null ? ` - ${formatBytes(total)}` : ''}`,
    height: null,
    estimatedBytes: total
  }
  return extension === 'mp3' ? [original] : [original, convert('a-mp3', 'Convert to MP3')]
}

function directExtensionOf(url: string): string | null {
  try {
    const path = new URL(url).pathname
    const dot = path.lastIndexOf('.')
    if (dot < 0 || path.lastIndexOf('/') > dot) return null
    const extension = path.slice(dot + 1).toLowerCase()
    return DIRECT_MEDIA_EXTENSIONS.has(extension) ? extension : null
  } catch {
    return null
  }
}

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(value >= 10 ? 1 : 2)} ${units[unit]}`
}

/** Accepts a person-typed link and returns a clean, credential-free http(s) URL. */
export function normalizeExtractableUrl(input: string): string {
  const trimmed = input.trim()
  if (trimmed === '' || /\s/.test(trimmed)) throw new Error('Enter a single web link.')

  let candidate = trimmed
  if (!/^[a-z][a-z0-9+.-]*:/i.test(candidate)) candidate = `https://${candidate}`

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    throw new Error('That does not look like a valid web link.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https links are supported.')
  }
  const host = parsed.hostname
  const looksLikeHost = host.includes('.') || host === 'localhost' || /^\[[0-9a-f:]+\]$/i.test(host)
  if (host === '' || !looksLikeHost) {
    throw new Error('That does not look like a valid web link.')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Links that contain a username or password are not supported.')
  }
  return parsed.toString()
}

async function defaultRunJson(
  executable: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  signal: AbortSignal
): Promise<string> {
  const result = await runProcess({ executable, args, env, signal, collectStdout: true })
  if (result.aborted) throw new Error('The link check was cancelled or timed out.')
  if (result.exitCode !== 0) throw new Error(friendlyYtDlpError(result.stderrTail))
  return result.stdout
}

export class ExtractorService {
  private readonly resolve: () => ResolvedExtractor
  private readonly cacheDir: string
  private readonly runJson: NonNullable<ExtractorServiceOptions['runJson']>
  private readonly fetcher: typeof fetch
  private readonly now: () => number
  private readonly createId: () => string
  private readonly probes = new Map<string, StoredProbe>()
  /** Pictures still to be fetched for freshly created records, keyed by record ID. */
  private readonly pendingPreviews = new Map<string, { candidates: string[]; referer: string | null }>()
  private versionPromise: Promise<string | null> | null = null

  constructor(options: ExtractorServiceOptions) {
    this.resolve = options.resolve
    this.cacheDir = options.cacheDir
    this.runJson = options.runJson ?? defaultRunJson
    this.fetcher = options.fetch ?? globalThis.fetch
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? randomUUID
  }

  async getStatus(): Promise<ExtractorStatus> {
    const tools = this.resolve()
    const ytDlpVersion = tools.ytDlpPath === null ? null : await this.readVersion(tools.ytDlpPath)
    const available = tools.ytDlpPath !== null && ytDlpVersion !== null
    const ffmpegAvailable = tools.ffmpegPath !== null

    let message: string | null = null
    if (!available) message = ENGINE_MISSING_MESSAGE
    else if (!ffmpegAvailable) {
      message = 'FFmpeg was not found. High-quality YouTube downloads and audio conversion need it. Run "npm run fetch-binaries".'
    } else if (tools.jsRuntime === null) {
      message = 'No JavaScript runtime was found. YouTube may fail until you run "npm run fetch-binaries".'
    }

    return {
      available,
      ytDlpVersion,
      ffmpegAvailable,
      jsRuntime: describeJsRuntime(tools.jsRuntime),
      message
    }
  }

  /** Inspects one link and stores the private result under a short-lived probe ID. */
  async probe(
    rawUrl: string,
    probeOptions: {
      signal?: AbortSignal
      referer?: string | null
      origin?: ProbeOrigin
      titleHint?: string | null
      durationHint?: number | null
      playlist?: boolean
    } = {}
  ): Promise<ExtractorProbeView> {
    const { signal } = probeOptions
    const referer = probeOptions.referer ?? null
    const origin = probeOptions.origin ?? 'link'
    const requestedUrl = normalizeExtractableUrl(rawUrl)
    const tools = this.resolve()
    if (tools.ytDlpPath === null) throw new Error(ENGINE_MISSING_MESSAGE)

    const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout

    const args = buildProbeArguments({
      url: requestedUrl,
      cacheDir: this.cacheDir,
      jsRuntime: tools.jsRuntime,
      ffmpegPath: tools.ffmpegPath,
      referer,
      playlist: probeOptions.playlist === true
    })
    const stdout = await this.runJson(tools.ytDlpPath, args, extractorEnvironment(tools.jsRuntime), combined)

    let json: unknown
    try {
      json = JSON.parse(stdout)
    } catch {
      throw new ProbeError('The extraction engine returned an unreadable result.')
    }
    let probe = normalizeProbe(json, requestedUrl)
    // A raw stream usually has a meaningless name ("master", "index"). The page's own title is better.
    const titleHint = probeOptions.titleHint?.trim() ?? ''
    if (origin === 'detected' && probe.kind === 'video' && titleHint !== '') {
      probe = { ...probe, title: titleHint }
    }
    // A raw playlist rarely states its length. The player on the page does, and the length is
    // what tells a movie from a trailer.
    const durationHint = probeOptions.durationHint ?? null
    if (origin === 'detected' && probe.kind === 'video' && probe.durationSeconds === null && durationHint !== null) {
      probe = { ...probe, durationSeconds: durationHint }
    }

    const thumbnailUrl =
      probe.kind === 'video'
        ? await this.fetchThumbnail(
            [
              ...probe.thumbnailCandidates,
              ...youtubePreviewUrls(probe.site, probe.id),
              ...previewCandidatesFrom(probe.thumbnails ?? [])
            ],
            referer,
            MAX_THUMBNAIL_BYTES,
            THUMBNAIL_TIMEOUT_MS
          )
        : null
    const options = probe.kind === 'video' ? buildVideoOptions(probe) : buildPlaylistOptions()

    this.evictExpired()
    const probeId = this.createId()
    this.probes.set(probeId, {
      createdAt: this.now(),
      requestedUrl,
      referer,
      probe,
      thumbnailUrl,
      options
    })
    return this.toView(probeId, origin, probe, thumbnailUrl, options)
  }

  /**
   * Inspects a plain media file (an .mp4 the page is playing) with one tiny ranged request.
   * VELO's own downloader handles these, so the extraction engine is not involved.
   */
  async probeDirect(
    candidate: ProbeCandidate,
    options: { signal?: AbortSignal; titleHint?: string | null; durationHint?: number | null; mode?: ProbeMode } = {}
  ): Promise<ExtractorProbeView> {
    const requestedUrl = normalizeExtractableUrl(candidate.url)
    const extension = directExtensionOf(requestedUrl)
    if (extension === null) throw new Error(UNSUPPORTED_URL_MESSAGE)

    const timeout = AbortSignal.timeout(20_000)
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    const fetcher = candidate.referer === null ? this.fetcher : withRefererFetch(this.fetcher, candidate.referer)
    const response = await fetcher(requestedUrl, {
      method: 'GET',
      headers: { range: 'bytes=0-0', accept: '*/*', 'accept-encoding': 'identity' },
      signal
    })
    await response.body?.cancel().catch(() => undefined)
    // A server that guards its files may refuse VELO's check yet serve the browser engine, which does
    // the download. The page itself is playing this file, so offer it with an unknown size.
    const refused = response.status === 401 || response.status === 403
    if (!refused && response.status !== 200 && response.status !== 206) {
      throw new Error(`The video server refused the request (HTTP ${response.status}).`)
    }
    const type = (response.headers.get('content-type') ?? '').toLowerCase()
    if (!refused && !/^(video|audio)\//.test(type) && !type.startsWith('application/octet-stream')) {
      throw new Error('That address is not a media file.')
    }
    const range = /\/(\d+)\s*$/.exec(response.headers.get('content-range') ?? '')
    const length = Number(response.headers.get('content-length'))
    const total = refused
      ? null
      : range ? Number(range[1]) : response.status === 200 && Number.isFinite(length) && length > 0 ? length : null

    const hostname = new URL(requestedUrl).hostname
    const fileTitle = decodeURIComponent(requestedUrl.split('?')[0]?.split('/').pop() ?? '').replace(/\.[^.]+$/, '')
    const title = options.titleHint?.trim() || fileTitle || hostname
    const video: NormalizedProbe = {
      kind: 'video',
      id: null,
      title,
      webpageUrl: requestedUrl,
      site: hostname,
      uploader: null,
      durationSeconds: options.durationHint ?? null,
      thumbnailCandidates: [],
      formats: []
    }
    const option: ExtractorQualityOption = {
      id: 'v-direct',
      kind: 'video',
      label: 'Original file',
      detail: `${extension.toUpperCase()}${total !== null ? ` - ${formatBytes(total)}` : ''}`,
      height: null,
      estimatedBytes: total
    }
    const choices = options.mode === 'audio' ? directAudioOptions(extension, total) : [option]

    this.evictExpired()
    const probeId = this.createId()
    this.probes.set(probeId, {
      createdAt: this.now(),
      requestedUrl,
      referer: candidate.referer,
      probe: video,
      thumbnailUrl: null,
      options: choices,
      directExtension: extension
    })
    return this.toView(probeId, candidate.origin ?? 'detected', video, null, choices)
  }

  /**
   * Checks every candidate and returns all that work, longest first. A page can hold several
   * videos (a short embedded trailer next to the full movie), so the person must be able to
   * choose; returning only the first hit would silently hide the one they want.
   */
  async probeAll(
    candidates: readonly ProbeCandidate[],
    options: {
      signal?: AbortSignal
      titleHint?: string | null
      durationHint?: number | null
      mode?: ProbeMode
      /** Caption files the open page uses, and that page's address. */
      pageCaptions?: { items: readonly PageCaption[]; referer: string | null }
    } = {}
  ): Promise<ExtractorProbeView[]> {
    const audio = options.mode === 'audio'
    const unique: ProbeCandidate[] = []
    const seen = new Set<string>()
    for (const candidate of candidates) {
      const key = `${candidate.url}|${candidate.referer ?? ''}|${candidate.playlist === true}`
      if (seen.has(key)) continue
      seen.add(key)
      unique.push(candidate)
    }

    const views: Array<ExtractorProbeView | null> = new Array(unique.length).fill(null)
    let best: Error | null = null
    let next = 0
    // With several files on a page, each needs its own file name or they all look the same.
    const severalFiles = unique.filter((candidate) => candidate.origin === 'detected' && directExtensionOf(candidate.url) !== null).length > 1
    const directIds = new Set<string>()
    const worker = async (): Promise<void> => {
      while (next < unique.length) {
        const index = next++
        const candidate = unique[index]
        if (candidate === undefined) continue
        try {
          let direct: ExtractorProbeView | null = null
          let directFailure: Error | null = null
          if (candidate.origin === 'detected' && directExtensionOf(candidate.url) !== null) {
            // A plain media file: VELO's own downloader handles it. The engine is only a fallback.
            try {
              direct = await this.probeDirect(candidate, {
                signal: options.signal,
                titleHint: candidate.isAd || (audio && severalFiles) ? null : options.titleHint ?? null,
                durationHint: audio || candidate.isAd ? candidate.durationSeconds ?? null : options.durationHint ?? null,
                mode: options.mode
              })
              if (audio) directIds.add(direct.probeId)
            } catch (directError) {
              directFailure = directError instanceof Error ? directError : new Error(String(directError))
              console.log(`[velo-extractor] direct check failed: ${directFailure.message}`)
            }
          }
          if (direct !== null) {
            views[index] = direct
          } else {
            try {
              views[index] = await this.probe(candidate.url, {
                signal: options.signal,
                referer: candidate.referer,
                origin: candidate.origin ?? 'link',
                playlist: candidate.playlist === true,
                titleHint: candidate.isAd ? null : options.titleHint ?? null,
                durationHint: candidate.isAd || (audio && severalFiles) ? candidate.durationSeconds ?? null : options.durationHint ?? null
              })
              if (audio) views[index] = this.keepAudioOnly(views[index] as ExtractorProbeView)
            } catch (engineError) {
              // The direct check's reason (for example "HTTP 403") is clearer than a generic engine error.
              throw directFailure ?? engineError
            }
          }
          if (candidate.isAd) views[index] = { ...(views[index] as ExtractorProbeView), isAd: true }
          const view = views[index]
          if (view && !view.isAd && options.pageCaptions && (view.origin === 'detected' || view.origin === 'page')) {
            views[index] = this.addPageCaptions(view, options.pageCaptions)
          }
          console.log(`[velo-extractor] ok (${candidate.origin ?? 'link'}): ${candidate.url.split('?')[0]} -> ${views[index]?.title} ${views[index]?.durationSeconds ?? '?'}s`)
        } catch (error) {
          const failure = error instanceof Error ? error : new Error(String(error))
          console.log(`[velo-extractor] no (${candidate.origin ?? 'link'}): ${candidate.url.split('?')[0]} -> ${failure.message}`)
          // A specific reason (private video, needs login...) beats the generic "nothing found".
          if (best === null || (best.message === UNSUPPORTED_URL_MESSAGE && failure.message !== UNSUPPORTED_URL_MESSAGE)) {
            best = failure
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, unique.length) }, () => worker()))

    // The same video is often reachable twice (its watch page and its embed address). Keep the first.
    const taken = new Set<string>()
    const found = views.filter((view): view is ExtractorProbeView => {
      if (view === null) return false
      // Separate audio files are separate results, even when name and length match.
      if (directIds.has(view.probeId)) return true
      // On an ordinary site the page "playlist" is only those same files again.
      if (directIds.size > 0 && view.origin === 'page' && view.kind === 'playlist' && view.site === 'Generic') return false
      const key = `${view.isAd === true}|${view.kind}|${view.title}|${view.durationSeconds ?? ''}`
      if (taken.has(key)) return false
      taken.add(key)
      return true
    })
    if (found.length === 0) {
      if (audio && (best as Error | null)?.message === UNSUPPORTED_URL_MESSAGE) throw new Error(NO_AUDIO_MESSAGE)
      throw best ?? new Error('Open a web page in this tab first.')
    }

    // Ads after everything else. Otherwise longest first, so the full movie comes before a trailer. Unknown lengths go last;
    // ties keep the order the candidates were given in.
    return found
      .map((view, index) => ({ view, index }))
      .sort((a, b) => Number(a.view.isAd === true) - Number(b.view.isAd === true) || (b.view.durationSeconds ?? -1) - (a.view.durationSeconds ?? -1) || a.index - b.index)
      .map(({ view }) => view)
  }

  /** Builds queue-ready records for the chosen quality. The probe is consumed. */
  createRecords(
    probeId: string,
    optionId: string,
    captionIds: readonly string[] = [],
    entryIds?: readonly string[],
    embedThumbnail = true
  ): DownloadRecord[] {
    this.evictExpired()
    const stored = this.probes.get(probeId)
    if (!stored) throw new Error('This link check has expired. Check the link again.')
    if (/^t-\d{1,2}$/.test(optionId)) return this.createThumbnailRecord(stored, optionId, entryIds)
    if (optionId === CAPTIONS_ONLY) return this.createCaptionRecords(stored, captionIds, entryIds)
    const option = stored.options.find((candidate) => candidate.id === optionId)
    if (!option) throw new Error('That quality is not available. Check the link again.')

    const createdAt = this.now()
    const keepOriginal = option.id === 'v-direct' || option.id === 'a-direct'
    const container =
      keepOriginal && stored.directExtension !== undefined
        ? stored.directExtension
        : option.kind === 'audio' ? (option.id === 'a-mp3' ? 'mp3' : 'm4a') : 'mp4'
    const resolution = option.kind === 'video' && option.height !== null ? `${option.height}p` : null

    const cover = stored.probe.kind === 'video' ? bestCover(stored.probe.thumbnails ?? []) : null
    // "Merge thumbnail" off: the file is saved exactly as downloaded, with no cover picture put into it.
    const finish = (url: string, entryCover: ThumbnailOption | null): string =>
      embedThumbnail ? withCover(url, entryCover) : withoutCover(url)
    // Audio downloads get their captions as .srt files beside the audio (audio files cannot hold them).
    const tracks = this.captionsOf(stored.probe)
    const chosen = tracks.filter((_, index) => captionIds.includes(`c-${index}`))

    const records: DownloadRecord[] = []
    if (stored.probe.kind === 'video') {
      const video = stored.probe
      records.push(this.buildRecord({
        sourceUrl: finish(withCaptions(withReferer(video.webpageUrl ?? stored.requestedUrl, stored.referer), chosen), cover),
        title: video.title,
        fallbackName: this.fallbackName(video.site, video.id),
        container,
        resolution,
        totalBytes: option.estimatedBytes,
        thumbnailUrl: stored.thumbnailUrl,
        createdAt
      }))
    } else {
      const playlist = stored.probe
      const picked = this.pickedEntries(playlist.entries, entryIds)
      picked.forEach(({ entry, index }, position) => {
        const record = this.buildRecord({
          sourceUrl: finish(withCaptions(withReferer(entry.url, stored.referer), chosen), bestCover(entry.thumbnails ?? [])),
          title: entry.title,
          fallbackName: `${this.fallbackName(playlist.site, entry.id)} ${index + 1}`,
          container,
          resolution,
          totalBytes: null,
          thumbnailUrl: null,
          // The list shows newest first, so give earlier playlist items a later timestamp.
          createdAt: createdAt + (picked.length - position)
        })
        this.rememberPreview(record, playlist, entry, stored.referer)
        records.push(record)
      })
    }

    this.probes.delete(probeId)
    // Several files, or one file with its caption files beside it, are kept together in a folder.
    return this.inFolder(records, stored.probe.title, records.length > 1 || chosen.length > 0)
  }

  private inFolder(records: DownloadRecord[], title: string, group = records.length > 1): DownloadRecord[] {
    return group ? records.map((record) => ({ ...record, folder: title })) : records
  }

  /** One small .srt download per chosen caption, and no video. */
  /** The playlist tracks to download, each with its place in the list. No choice given means all of them. */
  private pickedEntries(
    entries: readonly PlaylistEntry[],
    entryIds?: readonly string[]
  ): Array<{ entry: PlaylistEntry; index: number }> {
    const all = entries.map((entry, index) => ({ entry, index }))
    if (entryIds === undefined) return all
    const picked = all.filter(({ index }) => entryIds.includes(`e-${index}`))
    if (picked.length === 0) throw new Error('Choose at least one track first.')
    return picked
  }

  private createCaptionRecords(
    stored: StoredProbe,
    captionIds: readonly string[],
    entryIds?: readonly string[]
  ): DownloadRecord[] {
    const tracks = this.captionsOf(stored.probe)
    const chosen = tracks.filter((_, index) => captionIds.includes(`c-${index}`))
    if (chosen.length === 0) throw new Error('Choose at least one caption first.')
    const createdAt = this.now()
    const records: DownloadRecord[] = []
    const probe = stored.probe
    const items =
      probe.kind === 'video'
        ? [{ url: probe.webpageUrl ?? stored.requestedUrl, title: probe.title, name: this.fallbackName(probe.site, probe.id), entry: null as PlaylistEntry | null }]
        : this.pickedEntries(probe.entries, entryIds).map(({ entry, index }) => ({
            url: entry.url,
            title: entry.title,
            name: `${this.fallbackName(probe.site, entry.id)} ${index + 1}`,
            entry: entry as PlaylistEntry | null
          }))
    for (const item of items) {
      for (const track of chosen) {
        const record = this.buildRecord({
            sourceUrl: withCaptions(withReferer(item.url, stored.referer), [track]),
            title: `${item.title ?? item.name}${chosen.length > 1 || items.length > 1 ? `.${track.lang.replace(/-orig$/, '')}` : ''}`,
            fallbackName: item.name,
            container: 'srt',
            resolution: null,
            totalBytes: null,
            thumbnailUrl: stored.thumbnailUrl,
            createdAt: createdAt + records.length * -1
          })
        if (item.entry !== null && probe.kind === 'playlist') this.rememberPreview(record, probe, item.entry, stored.referer)
        records.push(record)
      }
    }
    return this.inFolder(records, probe.title)
  }

  private captionsOf(probe: NormalizedProbe): CaptionTrack[] {
    // A playlist is not inspected video by video, so only English can be asked for.
    return probe.kind === 'video' ? probe.captions ?? [] : [{ kind: 'site', lang: 'en', label: 'English (when available)' }]
  }

  /** A playlist's items have different picture sizes, so it offers a size by rank instead. */
  private thumbnailChoices(probe: NormalizedProbe): Array<{ id: string; label: string }> {
    if (probe.kind === 'playlist') {
      return [
        { id: 't-0', label: 'Largest available' },
        { id: 't-1', label: 'Medium size' },
        { id: 't-2', label: 'Smallest' }
      ]
    }
    return (probe.thumbnails ?? []).map((option, index) => ({ id: `t-${index}`, label: thumbnailLabel(option) }))
  }

  /** Saves one picture size alone. The check stays valid so the video can still be downloaded. */
  private createThumbnailRecord(stored: StoredProbe, optionId: string, entryIds?: readonly string[]): DownloadRecord[] {
    const probe = stored.probe
    if (probe.kind === 'playlist') return this.createPlaylistThumbnailRecords(stored, probe, optionId, entryIds)
    const picture = probe.thumbnails?.[Number(optionId.slice(2))]
    if (picture === undefined) throw new Error('That picture size is not available. Check the link again.')
    const size = picture.width !== null && picture.height !== null ? ` (${picture.width}x${picture.height})` : ' (thumbnail)'
    return [
      this.buildRecord({
        sourceUrl: withThumbnailOnly(withReferer(probe.webpageUrl ?? stored.requestedUrl, stored.referer), picture),
        title: `${probe.title}${size}`,
        fallbackName: this.fallbackName(probe.site, probe.id),
        container: picture.format,
        resolution: null,
        totalBytes: null,
        thumbnailUrl: stored.thumbnailUrl,
        createdAt: this.now()
      })
    ]
  }

  /** One picture per chosen track: its largest, middle or smallest size. */
  private createPlaylistThumbnailRecords(
    stored: StoredProbe,
    playlist: PlaylistProbe,
    optionId: string,
    entryIds?: readonly string[]
  ): DownloadRecord[] {
    const rank = Number(optionId.slice(2))
    if (rank > 2) throw new Error('That picture size is not available. Check the link again.')
    const createdAt = this.now()
    const picked = this.pickedEntries(playlist.entries, entryIds)
    const records: DownloadRecord[] = []
    for (const { entry, index } of picked) {
      const sizes = this.entryPictures(playlist, entry)
      if (sizes.length === 0) continue
      const picture = rank === 0 ? sizes[0] : rank === 1 ? sizes[Math.floor((sizes.length - 1) / 2)] : sizes[sizes.length - 1]
      if (picture === undefined) continue
      const size = picture.width !== null && picture.height !== null ? ` (${picture.width}x${picture.height})` : ' (thumbnail)'
      const record = this.buildRecord({
        sourceUrl: withThumbnailOnly(withReferer(entry.url, stored.referer), picture),
        title: `${entry.title ?? `${this.fallbackName(playlist.site, entry.id)} ${index + 1}`}${size}`,
        fallbackName: `${this.fallbackName(playlist.site, entry.id)} ${index + 1}`,
        container: picture.format,
        resolution: null,
        totalBytes: null,
        thumbnailUrl: null,
        createdAt: createdAt + (picked.length - records.length)
      })
      this.rememberPreview(record, playlist, entry, stored.referer)
      records.push(record)
    }
    if (records.length === 0) throw new Error('The site lists no thumbnails for these items.')
    return this.inFolder(records, playlist.title)
  }

  /** The sizes of one playlist item, largest first. YouTube's own full-size picture is added for YouTube. */
  private entryPictures(playlist: PlaylistProbe, entry: PlaylistEntry): ThumbnailOption[] {
    const listed = entry.thumbnails ?? []
    if (!/youtube/i.test(playlist.site ?? '') || entry.id === null || !/^[\w-]{11}$/.test(entry.id)) return listed
    const own: ThumbnailOption = { url: `https://i.ytimg.com/vi/${entry.id}/maxresdefault.jpg`, width: 1280, height: 720, format: 'jpg' }
    return [own, ...listed.filter((option) => (option.width ?? 0) < 1280)]
  }

  private captionOptions(probe: NormalizedProbe): Array<{ id: string; label: string }> {
    return this.captionsOf(probe).map((track, index) => ({ id: `c-${index}`, label: track.label }))
  }

  private addPageCaptions(
    view: ExtractorProbeView,
    page: { items: readonly PageCaption[]; referer: string | null }
  ): ExtractorProbeView {
    const stored = this.probes.get(view.probeId)
    if (!stored || stored.probe.kind !== 'video') return view
    const captions = mergeCaptions(stored.probe.captions ?? [], page.items, stored.requestedUrl, page.referer)
    stored.probe = { ...stored.probe, captions }
    return { ...view, captions: this.captionOptions(stored.probe) }
  }

  /** Narrows a checked video (or playlist) to its sound choices. */
  private keepAudioOnly(view: ExtractorProbeView): ExtractorProbeView {
    const options = view.options.filter((option) => option.kind === 'audio')
    const stored = this.probes.get(view.probeId)
    if (stored) stored.options = options
    return { ...view, options: options.map((option) => ({ ...option })) }
  }

  private buildRecord(input: {
    sourceUrl: string
    title: string | null
    fallbackName: string
    container: string
    resolution: string | null
    totalBytes: number | null
    thumbnailUrl: string | null
    createdAt: number
  }): DownloadRecord {
    return {
      id: this.createId(),
      sourceUrl: input.sourceUrl,
      fileName: sanitizeDownloadFileName(`${input.title ?? input.fallbackName}.${input.container}`),
      filePath: null,
      partialPath: null,
      thumbnailUrl: input.thumbnailUrl,
      resolution: input.resolution,
      container: input.container,
      totalBytes: input.totalBytes,
      receivedBytes: 0,
      etag: null,
      lastModified: null,
      acceptRanges: null,
      status: 'queued',
      errorMessage: null,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
      completedAt: null
    }
  }

  private fallbackName(site: string | null, id: string | null): string {
    return [site ?? 'Video', id].filter((part): part is string => part !== null).join(' ')
  }

  private toView(
    probeId: string,
    origin: ProbeOrigin,
    probe: NormalizedProbe,
    thumbnailUrl: string | null,
    options: ExtractorQualityOption[]
  ): ExtractorProbeView {
    if (probe.kind === 'video') {
      return {
        probeId,
        origin,
        kind: 'video',
        title: probe.title,
        site: probe.site,
        uploader: probe.uploader,
        durationSeconds: probe.durationSeconds,
        thumbnailUrl,
        entryCount: 1,
        options: options.map((option) => ({ ...option })),
        captions: this.captionOptions(probe),
        thumbnails: this.thumbnailChoices(probe),
        entries: []
      }
    }
    return {
      probeId,
      origin,
      kind: 'playlist',
      title: probe.title,
      site: probe.site,
      uploader: probe.uploader,
      durationSeconds: null,
      thumbnailUrl: null,
      entryCount: probe.entries.length,
      ...(probe.totalCount !== undefined ? { totalCount: probe.totalCount } : {}),
      options: options.map((option) => ({ ...option })),
      captions: this.captionOptions(probe),
      thumbnails: this.thumbnailChoices(probe),
      entries: probe.entries.map((entry, index) => ({
        id: `e-${index}`,
        title: entry.title ?? `Track ${index + 1}`,
        durationSeconds: entry.durationSeconds
      }))
    }
  }

  /** Notes where a playlist track's list picture can be found. The picture itself is fetched by fillPreviews. */
  private rememberPreview(record: DownloadRecord, playlist: PlaylistProbe, entry: PlaylistEntry, referer: string | null): void {
    const candidates = [
      ...youtubePreviewUrls(playlist.site, entry.id),
      ...previewCandidatesFrom(entry.thumbnails ?? [])
    ]
    if (candidates.length > 0) this.pendingPreviews.set(record.id, { candidates, referer })
  }

  /**
   * Gives each playlist track's download its small list picture. Tracks of a playlist (a YouTube Mix
   * above all) are only listed, not opened one by one, so they have no picture until this runs.
   * It never fails: a track whose picture cannot be fetched simply keeps the placeholder, and the
   * whole step stops after a fixed time so a slow site cannot hold up adding the downloads.
   */
  async fillPreviews(records: readonly DownloadRecord[]): Promise<DownloadRecord[]> {
    const work = records.filter((record) => record.thumbnailUrl === null && this.pendingPreviews.has(record.id))
    const found = new Map<string, string>()
    const budget = AbortSignal.timeout(LIST_PREVIEW_BUDGET_MS)
    const queue = [...work]
    const worker = async (): Promise<void> => {
      for (let record = queue.shift(); record !== undefined && !budget.aborted; record = queue.shift()) {
        const pending = this.pendingPreviews.get(record.id)
        if (pending === undefined) continue
        const picture = await this.fetchThumbnail(pending.candidates, pending.referer, MAX_LIST_PREVIEW_BYTES, LIST_PREVIEW_TIMEOUT_MS, budget)
        if (picture !== null) found.set(record.id, picture)
      }
    }
    await Promise.all(Array.from({ length: Math.min(LIST_PREVIEW_CONCURRENCY, work.length) }, worker))
    for (const record of records) this.pendingPreviews.delete(record.id)
    return records.map((record) => (found.has(record.id) ? { ...record, thumbnailUrl: found.get(record.id) ?? null } : record))
  }

  /**
   * Fetches a small picture for a result or a list row and returns it as a data: image.
   * Each address is tried in turn (a site's best-looking size is often missing for older videos).
   * The type comes from the bytes, not from the server's label, and the page that embeds the video is
   * sent as the Referer because many sites refuse pictures requested from nowhere.
   */
  private async fetchThumbnail(
    candidates: readonly string[],
    referer: string | null,
    maxBytes: number,
    timeoutMs: number,
    outer?: AbortSignal
  ): Promise<string | null> {
    const fetcher = referer === null ? this.fetcher : withRefererFetch(this.fetcher, referer)
    for (const url of [...new Set(candidates)].filter((candidate) => candidate.startsWith('https://')).slice(0, PREVIEW_ATTEMPTS)) {
      if (outer?.aborted) return null
      try {
        const timeout = AbortSignal.timeout(timeoutMs)
        const response = await fetcher(url, {
          signal: outer ? AbortSignal.any([outer, timeout]) : timeout,
          redirect: 'follow',
          headers: { Accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8' }
        })
        if (!response.ok) continue
        const declared = Number(response.headers.get('content-length'))
        if (Number.isFinite(declared) && declared > maxBytes) {
          await response.body?.cancel().catch(() => undefined)
          continue
        }
        const bytes = Buffer.from(await response.arrayBuffer())
        if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) continue
        // The bytes decide; the server's own label is trusted only when the bytes are not recognised.
        const sniffed = imageFormatOf(bytes)
        const declaredType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
        const type = sniffed !== null ? PREVIEW_MIME[sniffed] : Object.values(PREVIEW_MIME).find((mime) => mime === declaredType)
        if (type === undefined) continue
        return `data:${type};base64,${bytes.toString('base64')}`
      } catch {
        // A missing thumbnail is cosmetic; try the next candidate.
      }
    }
    return null
  }

  private readVersion(executable: string): Promise<string | null> {
    if (this.versionPromise === null) {
      this.versionPromise = (async () => {
        try {
          const result = await runProcess({
            executable,
            args: ['--version'],
            env: extractorEnvironment(null),
            signal: AbortSignal.timeout(15_000),
            collectStdout: true
          })
          const version = result.stdout.trim().split(/\r?\n/)[0]?.trim() ?? ''
          return result.exitCode === 0 && /^[\w.+-]{3,40}$/.test(version) ? version : null
        } catch {
          return null
        }
      })().then((version) => {
        if (version === null) this.versionPromise = null
        return version
      })
    }
    return this.versionPromise
  }

  private evictExpired(): void {
    const cutoff = this.now() - PROBE_TTL_MS
    for (const [id, stored] of this.probes) {
      if (stored.createdAt < cutoff) this.probes.delete(id)
    }
    while (this.probes.size >= MAX_STORED_PROBES) {
      const oldest = this.probes.keys().next().value
      if (oldest === undefined) break
      this.probes.delete(oldest)
    }
  }
}
