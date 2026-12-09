import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, parse } from 'node:path'
import type { DownloadExecutionContext, DownloadExecutionResult, DownloadExecutor } from './DownloadManager.ts'
import type { DownloadFileManager } from './DownloadFileManager.ts'
import type { DownloadRecord } from './DownloadTypes.ts'
import type { DownloadStageId } from '@shared/downloads'
import { readCaptions } from '../extractor/captions.ts'
import type { ResolvedExtractor } from '../extractor/binaries.ts'
import { buildThumbnailArguments, splitReferer } from '../extractor/ytdlp.ts'
import { extractorEnvironment } from '../extractor/binaries.ts'
import { DIRECT_MEDIA_EXTENSIONS } from './createMediaDownloadRecord.ts'
import { imageFormatOf, isCoverDisabled, MAX_THUMBNAIL_FILE_BYTES, readCover, readThumbnailOnly } from '../extractor/thumbnails.ts'
import { runProcess, type RunProcessOptions, type RunProcessResult } from '../extractor/ytdlpProcess.ts'
import { failureHint, remuxTimeoutMs, replaceFile, savedNoun, STOPPED_NOTE } from './postProcessing.ts'

export interface CoverExecutorOptions {
  fileManager: DownloadFileManager
  resolve: () => ResolvedExtractor
  /** Lets yt-dlp look the picture up when the page listed none. Without it that fallback is skipped. */
  cacheDir?: string
  fetch?: typeof fetch
  /** Injectable for tests. */
  run?: (options: RunProcessOptions) => Promise<RunProcessResult>
  log?: (message: string) => void
}

const COVER_TIMEOUT_MS = 90_000
const AUDIO_EXTENSIONS = new Set(['.m4a', '.mp3'])
const VIDEO_EXTENSIONS = new Set(['.mp4', '.m4v', '.mov'])

async function fetchPicture(url: string, signal: AbortSignal, options: CoverExecutorOptions): Promise<Buffer> {
  const response = await (options.fetch ?? globalThis.fetch)(url, { signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length === 0 || bytes.length > MAX_THUMBNAIL_FILE_BYTES) throw new Error('unexpected picture size')
  if (imageFormatOf(bytes) === null) throw new Error('not a picture')
  return bytes
}

/**
 * Wraps the normal download so that:
 * - a "thumbnail only" download saves just the picture, and
 * - every finished video or audio file gets the site's thumbnail as its cover picture, so file
 *   managers and players show the same picture as the website. The media is already safe by then,
 *   so a cover problem is only a warning.
 */
export function createCoverExecutor(inner: DownloadExecutor, options: CoverExecutorOptions): DownloadExecutor {
  return async (record, context) => {
    const only = readThumbnailOnly(record.sourceUrl)
    if (only !== null && ['jpg', 'png', 'webp'].includes(record.container ?? '')) {
      return downloadPictureOnly(record, only, context, options)
    }
    // Which separate steps did the person ask for? The card shows each one on its own, in this order.
    const cover = readCover(record.sourceUrl)
    const plan = plannedStages(record, cover)
    await context.reportStages?.(plan)
    const result = await inner(record, context)
    // The video itself is saved now (and its captions, if they were asked for, have already been handled).
    await context.reportStage?.({ id: 'video', state: 'done' })
    // The person chose to keep the file untouched: no thumbnail is merged into it.
    if (isCoverDisabled(record.sourceUrl)) return result
    const extension = parse(result.filePath).ext.toLowerCase()
    if (!AUDIO_EXTENSIONS.has(extension) && !VIDEO_EXTENSIONS.has(extension)) {
      if (plan.includes('thumbnail')) {
        await context.reportStage?.({ id: 'thumbnail', state: 'warning', message: 'A thumbnail cannot be added to this file type.' })
      }
      return result
    }
    // Audio taken from a playlist or from YouTube Music often has no picture listed on the page.
    // The cover is then looked up from the video itself, so every file gets one the same way.
    // Already stopped while the captions were being added: nothing more to try, and nothing to blame.
    if (context.signal.aborted) return { ...result, published: true, warning: result.warning ?? STOPPED_NOTE }
    if (plan.includes('thumbnail')) await context.reportStage?.({ id: 'thumbnail', state: 'active' })
    try {
      const added = await addCover(result.filePath, record, cover, context, options)
      if (added === null) {
        if (plan.includes('thumbnail')) {
          await context.reportStage?.({ id: 'thumbnail', state: 'warning', message: 'No thumbnail picture was found for this video.' })
        }
        return result
      }
      await context.reportStage?.({ id: 'thumbnail', state: 'done' })
      return {
        ...result,
        receivedBytes: added.size,
        totalBytes: added.size,
        published: true,
        ...(added.preview !== null && record.thumbnailUrl === null ? { thumbnailUrl: added.preview } : {})
      }
    } catch (error) {
      // Cancel, pause or closing the app stopped this step. The file is fine; do not report a thumbnail problem.
      if (context.signal.aborted) return { ...result, published: true, warning: result.warning ?? STOPPED_NOTE }
      options.log?.(`cover failed: ${error instanceof Error ? error.message : String(error)}`)
      // Only worth a warning when the page did promise a picture.
      if (cover === null) return result
      const note = `The ${savedNoun(extension)} was saved, but its thumbnail could not be added${failureHint(error)}.`
      await context.reportStage?.({ id: 'thumbnail', state: 'warning', message: note })
      return { ...result, published: true, warning: result.warning ? `${result.warning} ${note}` : note }
    }
  }
}

/** File types FFmpeg can attach a cover picture to. */
const COVER_CONTAINERS = new Set(['mp4', 'm4v', 'mov', 'm4a', 'mp3'])

/**
 * The separate steps a download will go through: the video, then captions and a thumbnail when the person
 * asked for them. A plain single-step download (no captions, no chosen thumbnail) returns just ['video'],
 * which the manager treats as "show no steps". The caption-only (.srt) download is also a single step.
 */
export function plannedStages(
  record: Readonly<Pick<DownloadRecord, 'sourceUrl' | 'container'>>,
  cover: string | null
): DownloadStageId[] {
  const container = (record.container ?? '').toLowerCase()
  if (container === 'srt') return ['video']
  const plan: DownloadStageId[] = ['video']
  if (readCaptions(record.sourceUrl).length > 0) plan.push('captions')
  if (cover !== null && COVER_CONTAINERS.has(container)) plan.push('thumbnail')
  return plan
}

async function downloadPictureOnly(
  record: Readonly<DownloadRecord>,
  url: string,
  context: DownloadExecutionContext,
  options: CoverExecutorOptions
): Promise<DownloadExecutionResult> {
  const paths = await options.fileManager.prepare(record.fileName, {
    filePath: record.filePath,
    partialPath: record.partialPath
  }, record.folder)
  await context.reportProgress({ receivedBytes: 0, totalBytes: null, filePath: paths.filePath, partialPath: paths.partialPath })
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(COVER_TIMEOUT_MS)])
  // A YouTube video without a full-size picture still has a smaller one.
  let bytes: Buffer | null = null
  let failure: unknown = null
  for (const candidate of [url, ...youtubePictureUrls(record.sourceUrl).filter((other) => other !== url)]) {
    try {
      bytes = await fetchPicture(candidate, signal, options)
      break
    } catch (error) {
      failure ??= error
      if (signal.aborted) throw error
    }
  }
  if (bytes === null) throw failure instanceof Error ? failure : new Error('The picture could not be downloaded.')
  await writeFile(paths.partialPath, bytes)
  const finalPath = await options.fileManager.finalize(paths.partialPath, paths.filePath)
  return { filePath: finalPath, partialPath: null, receivedBytes: bytes.length, totalBytes: bytes.length }
}

export function buildCoverArguments(input: { media: string; cover: string; output: string; extension: string }): string[] {
  const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', input.media, '-i', input.cover]
  if (input.extension === '.mp3') {
    args.push('-map', '0:a', '-map', '1:v:0', '-c', 'copy', '-id3v2_version', '3')
    args.push('-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)')
  } else {
    // The picture becomes the last video stream and is marked as cover art, not as a second video.
    const videoStreams = AUDIO_EXTENSIONS.has(input.extension) ? 0 : 1
    args.push('-map', '0', '-map', '1:v:0', '-c', 'copy', `-disposition:v:${videoStreams}`, 'attached_pic')
  }
  args.push(input.output)
  return args
}

/** YouTube serves a picture for every video from its own image host, with no request to the site itself. */
function youtubePictureUrls(sourceUrl: string): string[] {
  try {
    const url = new URL(splitReferer(sourceUrl).url)
    const host = url.hostname.toLowerCase()
    if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) return []
    const id = url.searchParams.get('v')
    if (id === null || !/^[\w-]{11}$/.test(id)) return []
    return [`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`]
  } catch {
    return []
  }
}

function canAskExtractor(sourceUrl: string): boolean {
  try {
    const pathname = new URL(splitReferer(sourceUrl).url).pathname
    if (/\.(m3u8|mpd)$/i.test(pathname)) return false
    const extension = /\.([A-Za-z0-9]+)$/.exec(pathname)?.[1]?.toLowerCase()
    // A plain media file has no page to ask about.
    return extension === undefined || !DIRECT_MEDIA_EXTENSIONS.has(extension)
  } catch {
    return false
  }
}

/** Finds the picture for a finished file: the page's own, YouTube's, then whatever yt-dlp reports. */
async function findPicture(
  record: Readonly<DownloadRecord>,
  coverUrl: string | null,
  workDir: string,
  signal: AbortSignal,
  options: CoverExecutorOptions
): Promise<Buffer | null> {
  const attempts = [...(coverUrl === null ? [] : [coverUrl]), ...youtubePictureUrls(record.sourceUrl)]
  for (const url of attempts) {
    try {
      return await fetchPicture(url, signal, options)
    } catch (error) {
      if (signal.aborted) throw error
    }
  }
  const tools = options.resolve()
  if (tools.ytDlpPath === null || options.cacheDir === undefined || !canAskExtractor(record.sourceUrl)) return null
  const source = splitReferer(record.sourceUrl)
  const run = options.run ?? runProcess
  try {
    const outcome = await run({
      executable: tools.ytDlpPath,
      args: buildThumbnailArguments({
        url: source.url,
        referer: source.referer,
        workDir,
        cacheDir: options.cacheDir,
        jsRuntime: tools.jsRuntime,
        ffmpegPath: tools.ffmpegPath
      }),
      env: extractorEnvironment(tools.jsRuntime),
      signal
    })
    if (outcome.exitCode !== 0) options.log?.(`yt-dlp thumbnail: ${outcome.stderrTail.slice(-200)}`)
    const name = (await readdir(workDir)).find((entry) => /^media\.(jpg|jpeg|png|webp)$/i.test(entry))
    if (name === undefined) return null
    const bytes = await readFile(join(workDir, name))
    return bytes.length > 0 && bytes.length <= MAX_THUMBNAIL_FILE_BYTES && imageFormatOf(bytes) !== null ? bytes : null
  } catch (error) {
    if (signal.aborted) throw error
    return null
  }
}

/** A small embedded picture for the download list (the app only draws data: images). */
async function makePreview(
  bytes: Buffer,
  workDir: string,
  ffmpeg: string | null,
  signal: AbortSignal,
  options: CoverExecutorOptions
): Promise<string | null> {
  const MAX_PREVIEW_BYTES = 120 * 1024
  try {
    if (ffmpeg !== null) {
      const source = join(workDir, 'preview-source')
      const target = join(workDir, 'preview.jpg')
      await writeFile(source, bytes)
      const run = options.run ?? runProcess
      const outcome = await run({
        executable: ffmpeg,
        args: [
          '-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-protocol_whitelist', 'file',
          '-i', source, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '5', target
        ],
        env: { ...process.env },
        signal
      })
      if (outcome.exitCode === 0) {
            const small = await readFile(target)
        if (small.length > 0 && small.length <= MAX_PREVIEW_BYTES) return `data:image/jpeg;base64,${small.toString('base64')}`
      }
    }
    // Without FFmpeg a small original is still fine as it is.
    const type = imageFormatOf(bytes)
    if (type !== null && bytes.length <= MAX_PREVIEW_BYTES) {
      return `data:image/${type === 'jpg' ? 'jpeg' : type};base64,${bytes.toString('base64')}`
    }
  } catch (error) {
    if (signal.aborted) throw error
  }
  return null
}

async function addCover(
  media: string,
  record: Readonly<DownloadRecord>,
  coverUrl: string | null,
  context: DownloadExecutionContext,
  options: CoverExecutorOptions
): Promise<{ size: number; preview: string | null } | null> {
  const tools = options.resolve()
  const ffmpeg = tools.ffmpegPath
  if (ffmpeg === null) {
    if (coverUrl === null) return null
    throw new Error('FFmpeg is not available')
  }
  // Re-writing a big video takes longer than a small one, so the limit grows with the file.
  const mediaSize = await stat(media).then((info) => info.size, () => 0)
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(remuxTimeoutMs(COVER_TIMEOUT_MS, mediaSize))])
  const scratchOwner = `${media}.part`
  const workDir = await options.fileManager.prepareWorkDirectory(scratchOwner)
  const run = options.run ?? runProcess
  try {
    const bytes = await findPicture(record, coverUrl, workDir, signal, options)
    if (bytes === null) {
      if (coverUrl === null) return null
      throw new Error('no picture could be fetched')
    }
    const preview = await makePreview(bytes, workDir, ffmpeg, signal, options)
    let cover = join(workDir, 'cover.jpg')
    if (imageFormatOf(bytes) === 'jpg') await writeFile(cover, bytes)
    else {
      // Players only read JPEG or PNG covers, so a WebP picture is converted first.
      const source = join(workDir, 'cover-source')
      await writeFile(source, bytes)
      const converted = await run({
        executable: ffmpeg,
        args: ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', source, '-frames:v', '1', '-q:v', '2', cover],
        env: { ...process.env },
        signal
      })
      if (converted.exitCode !== 0) throw new Error('could not convert the picture')
    }
    const extension = parse(media).ext.toLowerCase()
    const output = join(workDir, `with-cover${extension}`)
    const outcome = await run({
      executable: ffmpeg,
      args: buildCoverArguments({ media, cover, output, extension }),
      env: { ...process.env },
      signal
    })
    if (outcome.exitCode !== 0 || outcome.aborted) throw new Error(outcome.stderrTail.slice(-200) || 'FFmpeg failed')
    const size = (await stat(output)).size
    if (size === 0) throw new Error('empty result')
    // The original is replaced only after FFmpeg has produced a complete file. A virus scanner or player can
    // hold it for a moment on Windows, so the swap is retried before giving up.
    await replaceFile(output, media, { signal })
    return { size, preview }
  } finally {
    await options.fileManager.removeWorkDirectory(scratchOwner).catch(() => undefined)
  }
}
