import { constants as fsConstants } from 'node:fs'
import { copyFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join, parse } from 'node:path'
import type { DownloadExecutionContext, DownloadExecutionResult, DownloadExecutor } from './DownloadManager.ts'
import type { DownloadFileManager } from './DownloadFileManager.ts'
import type { DownloadRecord } from './DownloadTypes.ts'
import { withRefererFetch } from './fallbackFetch.ts'
import { extractorEnvironment, type ResolvedExtractor } from '../extractor/binaries.ts'
import { readCaptions, type CaptionTrack } from '../extractor/captions.ts'
import { buildCaptionArguments, planFromRecord, splitReferer } from '../extractor/ytdlp.ts'
import { runProcess, type RunProcessOptions, type RunProcessResult } from '../extractor/ytdlpProcess.ts'

export interface CaptionExecutorOptions {
  fileManager: DownloadFileManager
  resolve: () => ResolvedExtractor
  cacheDir: string
  fetch?: typeof fetch
  /** Injectable for tests. */
  run?: (options: RunProcessOptions) => Promise<RunProcessResult>
  log?: (message: string) => void
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>
}

const MAX_CAPTION_BYTES = 5 * 1024 * 1024
const CAPTION_TIMEOUT_MS = 120_000

interface Fetched {
  track: CaptionTrack
  path: string
}

/**
 * Runs the normal download, then saves the chosen captions next to the video as .srt files
 * ("Name.srt", "Name.si.srt") and adds them to the video as selectable subtitle tracks.
 * The video is already safe by then, so a caption problem is reported as a warning only.
 */
export function createCaptionExecutor(inner: DownloadExecutor, options: CaptionExecutorOptions): DownloadExecutor {
  return async (record, context) => {
    // "Captions only": the download is the .srt file itself, so no video is fetched at all.
    if (record.container === 'srt') return downloadCaptionOnly(record, context, options)
    const result = await inner(record, context)
    const tracks = readCaptions(record.sourceUrl)
    if (tracks.length === 0 || planFromRecord(record).mode === 'audio') return result
    try {
      return await addCaptions(record, tracks, result, context, options)
    } catch (error) {
      options.log?.(`captions failed: ${error instanceof Error ? error.message : String(error)}`)
      return { ...result, published: true, warning: 'The video was saved, but its captions could not be added.' }
    }
  }
}

async function downloadCaptionOnly(
  record: Readonly<DownloadRecord>,
  context: DownloadExecutionContext,
  options: CaptionExecutorOptions
): Promise<DownloadExecutionResult> {
  const track = readCaptions(record.sourceUrl)[0]
  if (track === undefined) throw new Error('No caption was chosen for this download.')
  const paths = await options.fileManager.prepare(record.fileName, {
    filePath: record.filePath,
    partialPath: record.partialPath
  })
  const workDir = await options.fileManager.prepareWorkDirectory(paths.partialPath)
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(CAPTION_TIMEOUT_MS)])
  try {
    await context.reportProgress({
      receivedBytes: 0,
      totalBytes: null,
      filePath: paths.filePath,
      partialPath: paths.partialPath
    })
    const [fetched] =
      track.kind === 'site'
        ? await fetchSiteCaptions(record, [track], workDir, signal, options)
        : await fetchFileCaptions([track], workDir, signal, options)
    if (fetched === undefined) {
      throw new Error(
        `The ${track.label} captions could not be downloaded. The site may be limiting requests; try again in a few minutes.`
      )
    }
    await rename(fetched.path, paths.partialPath)
    const finalPath = await options.fileManager.finalize(paths.partialPath, paths.filePath)
    const size = (await stat(finalPath)).size
    return { filePath: finalPath, partialPath: null, receivedBytes: size, totalBytes: size }
  } finally {
    await options.fileManager.removeWorkDirectory(paths.partialPath).catch(() => undefined)
  }
}

async function addCaptions(
  record: Readonly<DownloadRecord>,
  tracks: CaptionTrack[],
  result: DownloadExecutionResult,
  context: DownloadExecutionContext,
  options: CaptionExecutorOptions
): Promise<DownloadExecutionResult> {
  const video = result.filePath
  const scratchOwner = `${video}.part`
  const workDir = await options.fileManager.prepareWorkDirectory(scratchOwner)
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(CAPTION_TIMEOUT_MS)])
  try {
    await context.reportProgress({
      receivedBytes: result.receivedBytes ?? 0,
      totalBytes: result.totalBytes,
      speedBytesPerSec: null,
      etaSeconds: null,
      phase: 'merging'
    })

    const fetched = [
      ...(await fetchSiteCaptions(record, tracks, workDir, signal, options)),
      ...(await fetchFileCaptions(tracks, workDir, signal, options))
    ].sort((a, b) => tracks.indexOf(a.track) - tracks.indexOf(b.track))

    // "Name.srt" is what every player picks up by itself; further languages carry their code.
    const base = join(dirname(video), parse(video).name)
    for (const [index, caption] of fetched.entries()) {
      const lang = caption.track.lang.replace(/-orig$/, '')
      await publish(caption.path, index === 0 ? base : `${base}.${lang}`)
    }

    const embedded = fetched.length > 0 && (await embed(video, fetched, workDir, signal, options))
    const size = embedded ? (await stat(video)).size : null
    const failed = tracks.filter((track) => !fetched.some((item) => item.track === track))
    const missing = failed.length
    return {
      ...result,
      ...(size === null ? {} : { receivedBytes: size, totalBytes: size }),
      published: true,
      warning:
        missing > 0
          ? `The video was saved, but ${missing} of ${tracks.length} captions could not be downloaded (${failed.map((track) => track.label).join(', ')}). The site may be limiting requests; try again in a few minutes.`
          : null
    }
  } finally {
    await options.fileManager.removeWorkDirectory(scratchOwner).catch(() => undefined)
  }
}

async function fetchSiteCaptions(
  record: Readonly<DownloadRecord>,
  tracks: CaptionTrack[],
  workDir: string,
  signal: AbortSignal,
  options: CaptionExecutorOptions
): Promise<Fetched[]> {
  const wanted = tracks.filter((track) => track.kind === 'site')
  const tools = options.resolve()
  if (wanted.length === 0 || tools.ytDlpPath === null) return []
  const got = new Map<CaptionTrack, Fetched>()
  // Sites rate-limit caption requests (HTTP 429), so the missing ones are retried after a pause.
  for (let pass = 0; pass < 3 && got.size < wanted.length; pass += 1) {
    if (pass > 0) await pause(pass === 1 ? 6000 : 15000, signal, options)
    const missing = wanted.filter((track) => !got.has(track))
    for (const fetched of await runSiteCaptions(record, missing, workDir, signal, options)) got.set(fetched.track, fetched)
  }
  return [...got.values()]
}

async function pause(ms: number, signal: AbortSignal, options: CaptionExecutorOptions): Promise<void> {
  await (options.sleep ?? ((delay: number) => new Promise<void>((resolve) => setTimeout(resolve, delay))))(ms)
  signal.throwIfAborted()
}

async function runSiteCaptions(
  record: Readonly<DownloadRecord>,
  wanted: CaptionTrack[],
  workDir: string,
  signal: AbortSignal,
  options: CaptionExecutorOptions
): Promise<Fetched[]> {
  const tools = options.resolve()
  const source = splitReferer(record.sourceUrl)
  const run = options.run ?? runProcess
  const outcome = await run({
    executable: tools.ytDlpPath as string,
    args: buildCaptionArguments({
      url: source.url,
      referer: source.referer,
      languages: wanted.map((track) => track.lang),
      workDir,
      cacheDir: options.cacheDir,
      jsRuntime: tools.jsRuntime,
      ffmpegPath: tools.ffmpegPath
    }),
    env: extractorEnvironment(tools.jsRuntime),
    signal
  })
  if (outcome.exitCode !== 0) options.log?.(`yt-dlp captions: ${outcome.stderrTail.slice(-300)}`)

  const names = new Set(await readdir(workDir))
  return wanted
    .filter((track) => names.has(`media.${track.lang}.srt`))
    .map((track) => ({ track, path: join(workDir, `media.${track.lang}.srt`) }))
}

async function fetchFileCaptions(
  tracks: CaptionTrack[],
  workDir: string,
  signal: AbortSignal,
  options: CaptionExecutorOptions
): Promise<Fetched[]> {
  const fetched: Fetched[] = []
  for (const [index, track] of tracks.entries()) {
    if (track.kind !== 'file') continue
    try {
      const base = options.fetch ?? globalThis.fetch
      const fetcher = track.referer === null ? base : withRefererFetch(base, track.referer)
      const response = await fetcher(track.url, { signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length === 0 || bytes.length > MAX_CAPTION_BYTES) throw new Error('unexpected size')
      const path = join(workDir, `file-${index}.srt`)
      await toSrt(bytes, join(workDir, `file-${index}.in`), path, signal, options)
      fetched.push({ track, path })
    } catch (error) {
      options.log?.(`caption file failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return fetched
}

async function toSrt(
  bytes: Buffer,
  input: string,
  output: string,
  signal: AbortSignal,
  options: CaptionExecutorOptions
): Promise<void> {
  const head = bytes.subarray(0, 200).toString('utf8').replace(/^﻿/, '').trimStart()
  const format = head.startsWith('WEBVTT') ? 'webvtt' : head.startsWith('[Script Info]') ? 'ass' : 'srt'
  if (bytes.includes('#xywh=')) throw new Error('preview pictures, not captions')
  if (format === 'srt') {
    if (!bytes.includes('-->')) throw new Error('not a caption file')
    // Kept byte for byte, so a file in any text encoding stays readable.
    await writeFile(output, bytes)
    return
  }
  const ffmpeg = options.resolve().ffmpegPath
  if (ffmpeg === null) throw new Error('FFmpeg is not available')
  await writeFile(input, bytes)
  const run = options.run ?? runProcess
  const outcome = await run({
    executable: ffmpeg,
    // The format is fixed and only local files are allowed: the input comes from a website.
    args: ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-protocol_whitelist', 'file', '-f', format, '-i', input, '-f', 'srt', output],
    env: { ...process.env },
    signal
  })
  if (outcome.exitCode !== 0) throw new Error('conversion failed')
}

/** Copies a caption beside the video without ever replacing a file that is already there. */
async function publish(from: string, base: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      await copyFile(from, `${base}${attempt === 0 ? '' : ` (${attempt})`}.srt`, fsConstants.COPYFILE_EXCL)
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('Unable to save the caption file.')
}

const SUBTITLE_CODECS: Record<string, string> = { '.mp4': 'mov_text', '.m4v': 'mov_text', '.mov': 'mov_text', '.webm': 'webvtt' }
const THREE_LETTER: Record<string, string> = {
  en: 'eng', si: 'sin', ta: 'tam', hi: 'hin', ar: 'ara', fr: 'fre', de: 'ger', es: 'spa',
  it: 'ita', ja: 'jpn', ko: 'kor', zh: 'chi', ru: 'rus', pt: 'por'
}

export function buildEmbedArguments(video: string, captions: ReadonlyArray<{ path: string; lang: string; label: string }>, codec: string, output: string): string[] {
  const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', video]
  for (const caption of captions) args.push('-protocol_whitelist', 'file', '-f', 'srt', '-i', caption.path)
  args.push('-map', '0:v?', '-map', '0:a?')
  captions.forEach((_, index) => args.push('-map', `${index + 1}:0`))
  args.push('-c', 'copy', '-c:s', codec)
  captions.forEach((caption, index) => {
    args.push(`-metadata:s:s:${index}`, `language=${THREE_LETTER[caption.lang.split('-')[0] ?? ''] ?? 'und'}`)
    args.push(`-metadata:s:s:${index}`, `title=${caption.label}`)
    args.push(`-disposition:s:${index}`, index === 0 ? 'default' : '0')
  })
  args.push(output)
  return args
}

/** Adds the subtitle tracks inside the video. The original is replaced only after FFmpeg succeeds. */
async function embed(
  video: string,
  captions: Fetched[],
  workDir: string,
  signal: AbortSignal,
  options: CaptionExecutorOptions
): Promise<boolean> {
  const extension = parse(video).ext.toLowerCase()
  const codec = SUBTITLE_CODECS[extension]
  const ffmpeg = options.resolve().ffmpegPath
  if (codec === undefined || ffmpeg === null) return false
  const output = join(workDir, `embedded${extension}`)
  const list = captions.map(({ path, track }) => ({ path, lang: track.lang, label: track.label }))
  try {
    const run = options.run ?? runProcess
    const outcome = await run({ executable: ffmpeg, args: buildEmbedArguments(video, list, codec, output), env: { ...process.env }, signal })
    if (outcome.exitCode !== 0 || outcome.aborted) {
      options.log?.(`embedding captions failed: ${outcome.stderrTail.slice(-300)}`)
      return false
    }
    if ((await stat(output)).size === 0) return false
    await rename(output, video)
    return true
  } catch (error) {
    // For example the video is open in a player. The .srt files are already saved.
    options.log?.(`embedding captions failed: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}
