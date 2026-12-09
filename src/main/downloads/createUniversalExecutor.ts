import type { DownloadExecutionContext, DownloadExecutor } from './DownloadManager.ts'
import { DIRECT_MEDIA_EXTENSIONS } from './createMediaDownloadRecord.ts'
import { ENGINE_MISSING_MESSAGE as ENGINE_MISSING } from '../extractor/ytdlp.ts'

/**
 * True when the record points straight at a media file whose extension matches the
 * file VELO will save. Those use the lightweight, resumable HTTP executor.
 * Everything else (YouTube and other pages, HLS/DASH manifests, format conversions)
 * goes to the yt-dlp based extraction executor.
 */
export function usesDirectHttp(record: { sourceUrl: string; container: string | null }): boolean {
  let pathname: string
  try {
    pathname = new URL(record.sourceUrl).pathname
  } catch {
    return false
  }
  const dot = pathname.lastIndexOf('.')
  if (dot < 0 || pathname.lastIndexOf('/') > dot) return false
  const extension = pathname.slice(dot + 1).toLowerCase()
  return DIRECT_MEDIA_EXTENSIONS.has(extension) && extension === (record.container ?? '').toLowerCase()
}

export interface UniversalExecutorOptions {
  /** Plain resumable HTTP downloader for direct media files. */
  http: DownloadExecutor
  /** yt-dlp: platforms, pages and streaming manifests. */
  extractor: DownloadExecutor
  /** The browser engine: a plain file the server refuses VELO's own downloader. */
  browser?: DownloadExecutor
  /** FFmpeg alone: HLS/DASH streams, and a last resort for plain files. */
  ffmpeg?: DownloadExecutor
  log?: (message: string) => void
}

type Engine = 'http' | 'browser' | 'yt-dlp' | 'ffmpeg'

/** True for an HLS/DASH address (".m3u8"/".mpd" in the path or query). */
export function isStreamingManifest(sourceUrl: string): boolean {
  try {
    const parsed = new URL(sourceUrl)
    return /\.(m3u8|mpd)(?=$|[/?&#;%])/i.test(parsed.pathname + parsed.search)
  } catch {
    return false
  }
}

/** The engines to try, in order, for one download. */
export function engineOrder(record: { sourceUrl: string; container: string | null }): Engine[] {
  if (usesDirectHttp(record)) return ['http', 'browser', 'yt-dlp', 'ffmpeg']
  if (isStreamingManifest(record.sourceUrl)) return ['yt-dlp', 'ffmpeg']
  // Saving only the sound of a video file: FFmpeg can do that too if yt-dlp is refused.
  if (isAudioContainer(record.container) && isMediaFileAddress(record.sourceUrl)) return ['yt-dlp', 'ffmpeg']
  return ['yt-dlp']
}

function isAudioContainer(container: string | null): boolean {
  return container === 'm4a' || container === 'mp3'
}

function isMediaFileAddress(sourceUrl: string): boolean {
  try {
    const extension = /\.([A-Za-z0-9]+)$/.exec(new URL(sourceUrl).pathname)?.[1]?.toLowerCase()
    return extension !== undefined && DIRECT_MEDIA_EXTENSIONS.has(extension)
  } catch {
    return false
  }
}

/** True when the failure says "this engine cannot do it", so a different engine is worth a try. */
function isEngineSkip(error: unknown): boolean {
  return error instanceof Error && (error.name === 'EngineSkipped' || error.constructor?.name === 'EngineSkipped')
}

const REFUSAL = /HTTP status (4\d\d)\b|HTTP 4\d\d\b|refused|certificate|not supported|connection failed|could not|did not start|did not allow|no data/i
const ENGINE_NAMES: Record<Engine, string> = {
  http: 'plain downloader',
  browser: 'browser engine',
  'yt-dlp': 'yt-dlp',
  ffmpeg: 'FFmpeg'
}

/**
 * Chooses the engine for each download and switches to the next one when an engine fails.
 * DownloadManager still sees a single executor. A download that already received data keeps
 * its own engine and resumes there; the next engine is only tried for failures at the start
 * or for refusals, so progress is never thrown away needlessly.
 */
export function createUniversalExecutor(options: UniversalExecutorOptions): DownloadExecutor {
  const executors: Record<Engine, DownloadExecutor | undefined> = {
    http: options.http,
    browser: options.browser,
    'yt-dlp': options.extractor,
    ffmpeg: options.ffmpeg
  }
  const log = options.log ?? ((message: string) => console.log(`[velo-extractor] ${message}`))

  return async (record, context) => {
    const chain = engineOrder(record).filter((engine) => executors[engine] !== undefined)
    // Engines after the first also need the file slot the earlier one allocated.
    let filePath = record.filePath
    let partialPath = record.partialPath
    let receivedAny = false
    const tracked: DownloadExecutionContext = {
      ...context,
      reportProgress: async (update) => {
        if (update.filePath !== undefined && update.partialPath !== undefined) {
          filePath = update.filePath
          partialPath = update.partialPath
        }
        if (update.receivedBytes > 0) receivedAny = true
        return context.reportProgress(update)
      }
    }

    const failures: Array<{ engine: Engine; error: Error }> = []
    for (const [index, engine] of chain.entries()) {
      const executor = executors[engine] as DownloadExecutor
      try {
        return await executor(index === 0 ? record : { ...record, filePath, partialPath }, tracked)
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error))
        if (context.signal.aborted) throw failure
        const skip = isEngineSkip(failure) || failure.message === ENGINE_MISSING
        if (!skip) failures.push({ engine, error: failure })
        const next = chain[index + 1]
        // Data already arrived and the failure is not a refusal: keep this engine's resume behavior.
        if (!skip && receivedAny && !REFUSAL.test(failure.message)) throw failure
        if (next === undefined) break
        log(`${ENGINE_NAMES[engine]} ${skip ? 'is not available' : `failed (${failure.message})`}; trying the ${ENGINE_NAMES[next]}`)
      }
    }
    const first = failures[0]?.error
    if (first === undefined) throw new Error(ENGINE_MISSING)
    throw first
  }
}

