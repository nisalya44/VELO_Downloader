import { constants as fsConstants } from 'node:fs'
import { copyFile, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join, parse } from 'node:path'
import type { DownloadExecutionContext, DownloadExecutionResult, DownloadExecutor } from './DownloadManager.ts'
import type { DownloadFileManager } from './DownloadFileManager.ts'
import type { DownloadRecord } from './DownloadTypes.ts'
import { withRefererFetch } from './fallbackFetch.ts'
import { extractorEnvironment, type ResolvedExtractor } from '../extractor/binaries.ts'
import { readCaptions, type CaptionTrack } from '../extractor/captions.ts'
import { buildCaptionArguments, splitReferer } from '../extractor/ytdlp.ts'
import { runProcess, type RunProcessOptions, type RunProcessResult } from '../extractor/ytdlpProcess.ts'
import { failureHint, remuxTimeoutMs, replaceFile, savedNoun, STOPPED_NOTE } from './postProcessing.ts'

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
  /** Time allowed for site captions per download, waiting in line included. Tests shorten it. */
  stageBudgetMs?: number
}

const MAX_CAPTION_BYTES = 5 * 1024 * 1024
const CAPTION_TIMEOUT_MS = 120_000
/**
 * The most time one download spends getting site captions, waiting in line and cooling down included.
 * Without a limit a file that is already saved sat at "Merging 100%" for minutes behind other requests.
 */
const CAPTION_STAGE_BUDGET_MS = 90_000
const RATE_LIMITED = /HTTP Error 429|Too Many Requests/i
/** Pause between two caption requests, and the first/longest pause after the site says "too many". */
const REQUEST_GAP_MS = 4000
const FIRST_COOLDOWN_MS = 20_000
const MAX_COOLDOWN_MS = 240_000

/**
 * Every caption request to a site goes through one line. Each video starts its own yt-dlp run, and a
 * playlist starts many at once; sites such as YouTube answer that burst with HTTP 429 (Too Many Requests).
 * Here the runs go one at a time with a pause between them, and the pause grows after every 429.
 */
class CaptionThrottle {
  private tail: Promise<void> = Promise.resolve()
  private nextAt = 0
  private cooldown = 0
  /** True while the most recent run was refused with HTTP 429. */
  limited = false

  async run<T>(signal: AbortSignal, options: CaptionExecutorOptions, task: () => Promise<T>): Promise<T> {
    const previous = this.tail
    let release: () => void = () => undefined
    const mine = new Promise<void>((resolve) => {
      release = resolve
    })
    // The next caller waits for everyone before this one and for this one, even if this one stops waiting early.
    this.tail = Promise.all([previous, mine]).then(() => undefined)
    try {
      // Stopping (or running out of time) works while still waiting in line, not only once it is this one's turn.
      await untilOrAborted(previous, signal)
      signal.throwIfAborted()
      const wait = this.nextAt - Date.now()
      if (wait > 0) await sleepFor(wait, signal, options)
      return await task()
    } finally {
      release()
    }
  }

  finished(rateLimited: boolean): void {
    this.limited = rateLimited
    this.cooldown = rateLimited ? Math.min(this.cooldown === 0 ? FIRST_COOLDOWN_MS : this.cooldown * 2, MAX_COOLDOWN_MS) : 0
    this.nextAt = Date.now() + (rateLimited ? this.cooldown : REQUEST_GAP_MS)
  }
}

const throttles = new WeakMap<CaptionExecutorOptions, CaptionThrottle>()

function throttleFor(options: CaptionExecutorOptions): CaptionThrottle {
  let throttle = throttles.get(options)
  if (throttle === undefined) {
    throttle = new CaptionThrottle()
    throttles.set(options, throttle)
  }
  return throttle
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('Download stopped.')
}

/** Resolves with the promise, or rejects as soon as the signal aborts. */
function untilOrAborted(promise: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortReason(signal))
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => reject(abortReason(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    void promise.then(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    })
  })
}

/** Waits, and stops waiting at once when the download is paused or cancelled. */
async function sleepFor(ms: number, signal: AbortSignal, options: CaptionExecutorOptions): Promise<void> {
  if (options.sleep !== undefined) {
    await options.sleep(ms)
    signal.throwIfAborted()
    return
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortReason(signal))
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
}

const workSignal = (context: DownloadExecutionContext, sizeBytes?: number | null): AbortSignal =>
  AbortSignal.any([context.signal, AbortSignal.timeout(remuxTimeoutMs(CAPTION_TIMEOUT_MS, sizeBytes))])

interface Fetched {
  track: CaptionTrack
  path: string
}

/**
 * Runs the normal download, then saves the chosen captions next to the file as .srt files
 * ("Name.srt", "Name.si.srt") and, for a video, adds them as selectable subtitle tracks.
 * The download is already safe by then, so a caption problem is reported as a warning only.
 */
export function createCaptionExecutor(inner: DownloadExecutor, options: CaptionExecutorOptions): DownloadExecutor {
  return async (record, context) => {
    // "Captions only": the download is the .srt file itself, so no video is fetched at all.
    if (record.container === 'srt') return downloadCaptionOnly(record, context, options)
    const result = await inner(record, context)
    const tracks = readCaptions(record.sourceUrl)
    // Audio gets its captions as .srt files beside it; a video also carries them inside.
    if (tracks.length === 0) return result
    // The video is saved; from here on the card shows the captions as their own step.
    await context.reportStage?.({ id: 'video', state: 'done' })
    await context.reportStage?.({ id: 'captions', state: 'active' })
    try {
      const withCaptions = await addCaptions(record, tracks, result, context, options)
      const note = withCaptions.warning ?? null
      await context.reportStage?.(
        note === null ? { id: 'captions', state: 'done' } : { id: 'captions', state: 'warning', message: note }
      )
      return withCaptions
    } catch (error) {
      // Cancel, pause or closing the app stopped the extras. The file is fine, so say that plainly
      // instead of blaming the captions.
      if (context.signal.aborted) return { ...result, published: true, warning: result.warning ?? STOPPED_NOTE }
      options.log?.(`captions failed: ${error instanceof Error ? error.message : String(error)}`)
      const note = `The ${savedNoun(parse(result.filePath).ext)} was saved, but its captions could not be added${failureHint(error)}.`
      await context.reportStage?.({ id: 'captions', state: 'warning', message: note })
      return { ...result, published: true, warning: note }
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
  }, record.folder)
  const workDir = await options.fileManager.prepareWorkDirectory(paths.partialPath)
  try {
    await context.reportProgress({
      receivedBytes: 0,
      totalBytes: null,
      filePath: paths.filePath,
      partialPath: paths.partialPath
    })
    // Waiting in line behind other caption requests must not use up this download's time limit.
    const [fetched] =
      track.kind === 'site'
        ? await fetchSiteCaptions(record, [track], workDir, context.signal, options)
        : await fetchFileCaptions([track], workDir, workSignal(context), options)
    if (fetched === undefined) {
      throw new Error(
        throttleFor(options).limited
          ? `The site is limiting caption requests (too many requests). Wait a few minutes, then press Retry to get the ${track.label} captions.`
          : `The ${track.label} captions could not be downloaded. The site may be limiting requests; try again in a few minutes.`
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
  try {
    await context.reportProgress({
      receivedBytes: result.receivedBytes ?? 0,
      totalBytes: result.totalBytes,
      speedBytesPerSec: null,
      etaSeconds: null,
      phase: 'merging'
    })

    const siteCaptions = await fetchSiteCaptions(record, tracks, workDir, context.signal, options)
    // Fresh time limit: the line for site captions can be long. Re-writing a big video takes longer.
    const signal = workSignal(context, result.receivedBytes)
    const fetched = [...siteCaptions, ...(await fetchFileCaptions(tracks, workDir, signal, options))].sort((a, b) => tracks.indexOf(a.track) - tracks.indexOf(b.track))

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
    const limited = throttleFor(options).limited
    return {
      ...result,
      ...(size === null ? {} : { receivedBytes: size, totalBytes: size }),
      published: true,
      warning:
        missing > 0
          ? `The ${savedNoun(parse(video).ext)} was saved, but ${missing} of ${tracks.length} captions could not be downloaded (${failed.map((track) => track.label).join(', ')}). ${limited ? 'The site is limiting caption requests, so wait a few minutes before retrying.' : 'The site may be limiting requests; try again in a few minutes.'}`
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
  const throttle = throttleFor(options)
  // Waiting in line and cooling down count against one time budget. Stopping the download still ends it at once.
  const budgeted = AbortSignal.any([signal, AbortSignal.timeout(options.stageBudgetMs ?? CAPTION_STAGE_BUDGET_MS)])
  // Sites rate-limit caption requests (HTTP 429). The runs share one line with growing pauses, and
  // the tracks that are still missing are asked for again, but only when the site said "too many".
  for (let pass = 0; pass < 3 && got.size < wanted.length; pass += 1) {
    const missing = wanted.filter((track) => !got.has(track))
    let step: { fetched: Fetched[]; rateLimited: boolean }
    try {
      step = await throttle.run(budgeted, options, async () => {
        let outcome: { fetched: Fetched[]; rateLimited: boolean } | null = null
        try {
          outcome = await runSiteCaptions(record, missing, workDir, budgeted, options)
        } finally {
          throttle.finished(outcome?.rateLimited ?? false)
        }
        return outcome
      })
    } catch (error) {
      if (signal.aborted) throw error
      // Out of time, not stopped: keep what was fetched. The missing ones are reported as a warning.
      options.log?.('captions: gave up waiting for the site')
      throttle.limited ||= got.size < wanted.length
      break
    }
    for (const item of step.fetched) got.set(item.track, item)
    if (!step.rateLimited) break
  }
  return [...got.values()]
}

async function runSiteCaptions(
  record: Readonly<DownloadRecord>,
  wanted: CaptionTrack[],
  workDir: string,
  signal: AbortSignal,
  options: CaptionExecutorOptions
): Promise<{ fetched: Fetched[]; rateLimited: boolean }> {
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
    // Only the run itself is timed, not the wait for a turn.
    signal: AbortSignal.any([signal, AbortSignal.timeout(CAPTION_TIMEOUT_MS)])
  })
  if (outcome.exitCode !== 0) options.log?.(`yt-dlp captions: ${outcome.stderrTail.slice(-300)}`)

  const names = new Set(await readdir(workDir))
  const fetched = wanted
    .filter((track) => names.has(`media.${track.lang}.srt`))
    .map((track) => ({ track, path: join(workDir, `media.${track.lang}.srt`) }))
  // yt-dlp exits 0 when some captions fail with 429, so the message is checked, not the exit code.
  const rateLimited = fetched.length < wanted.length && RATE_LIMITED.test(outcome.stderrTail)
  return { fetched, rateLimited }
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
    const target = `${base}${attempt === 0 ? '' : ` (${attempt})`}.srt`
    try {
      await copyFile(from, target, fsConstants.COPYFILE_EXCL)
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      // The very same caption is already there (an earlier run of this download): nothing more to save.
      if (await sameContent(from, target)) return
    }
  }
  throw new Error('Unable to save the caption file.')
}

async function sameContent(a: string, b: string): Promise<boolean> {
  try {
    const [first, second] = await Promise.all([readFile(a), readFile(b)])
    return first.equals(second)
  } catch {
    return false
  }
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
    // A virus scanner or player can hold the video for a moment on Windows, so the swap is retried.
    await replaceFile(output, video, { signal })
    return true
  } catch (error) {
    // For example the video is open in a player. The .srt files are already saved.
    options.log?.(`embedding captions failed: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}
