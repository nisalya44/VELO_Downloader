import { rename, stat, writeFile } from 'node:fs/promises'
import { join, parse } from 'node:path'
import type { DownloadExecutionContext, DownloadExecutionResult, DownloadExecutor } from './DownloadManager.ts'
import type { DownloadFileManager } from './DownloadFileManager.ts'
import type { DownloadRecord } from './DownloadTypes.ts'
import type { ResolvedExtractor } from '../extractor/binaries.ts'
import { imageFormatOf, MAX_THUMBNAIL_FILE_BYTES, readCover, readThumbnailOnly } from '../extractor/thumbnails.ts'
import { runProcess, type RunProcessOptions, type RunProcessResult } from '../extractor/ytdlpProcess.ts'

export interface CoverExecutorOptions {
  fileManager: DownloadFileManager
  resolve: () => ResolvedExtractor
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
    const result = await inner(record, context)
    const cover = readCover(record.sourceUrl)
    if (cover === null) return result
    const extension = parse(result.filePath).ext.toLowerCase()
    if (!AUDIO_EXTENSIONS.has(extension) && !VIDEO_EXTENSIONS.has(extension)) return result
    try {
      const size = await addCover(result.filePath, cover, context, options)
      return { ...result, receivedBytes: size, totalBytes: size, published: true }
    } catch (error) {
      options.log?.(`cover failed: ${error instanceof Error ? error.message : String(error)}`)
      const note = 'The file was saved, but its thumbnail could not be added.'
      return { ...result, published: true, warning: result.warning ? `${result.warning} ${note}` : note }
    }
  }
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
  })
  await context.reportProgress({ receivedBytes: 0, totalBytes: null, filePath: paths.filePath, partialPath: paths.partialPath })
  const bytes = await fetchPicture(url, AbortSignal.any([context.signal, AbortSignal.timeout(COVER_TIMEOUT_MS)]), options)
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

async function addCover(
  media: string,
  coverUrl: string,
  context: DownloadExecutionContext,
  options: CoverExecutorOptions
): Promise<number> {
  const ffmpeg = options.resolve().ffmpegPath
  if (ffmpeg === null) throw new Error('FFmpeg is not available')
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(COVER_TIMEOUT_MS)])
  const scratchOwner = `${media}.part`
  const workDir = await options.fileManager.prepareWorkDirectory(scratchOwner)
  const run = options.run ?? runProcess
  try {
    const bytes = await fetchPicture(coverUrl, signal, options)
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
      if (converted.exitCode !== 0) cover = ''
      if (cover === '') throw new Error('could not convert the picture')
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
    // The original is replaced only after FFmpeg has produced a complete file.
    await rename(output, media)
    return size
  } finally {
    await options.fileManager.removeWorkDirectory(scratchOwner).catch(() => undefined)
  }
}
