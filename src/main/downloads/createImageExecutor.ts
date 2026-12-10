import { readFile, writeFile } from 'node:fs/promises'
import { join, parse } from 'node:path'
import type { DownloadExecutionContext, DownloadExecutionResult, DownloadExecutor } from './DownloadManager.ts'
import type { DownloadFileManager } from './DownloadFileManager.ts'
import { sanitizeDownloadFileName } from './DownloadFileManager.ts'
import type { ResolvedExtractor } from '../extractor/binaries.ts'
import { runProcess, type RunProcessOptions, type RunProcessResult } from '../extractor/ytdlpProcess.ts'
import { imageRequestHeaders } from '../images/ImageService.ts'
import { detectImageExtension, readImageJob, type ImageExtension, type ImageMode } from '../images/imageJob.ts'

export interface ImageExecutorOptions {
  fileManager: DownloadFileManager
  resolve: () => ResolvedExtractor
  fetch?: typeof fetch
  /** Injectable for tests. */
  run?: (options: RunProcessOptions) => Promise<RunProcessResult>
  log?: (message: string) => void
}

const MAX_IMAGE_BYTES = 80 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 120_000
const CONVERT_TIMEOUT_MS = 60_000

/** FFmpeg arguments that turn a picture into a JPG or PNG, optionally smaller. */
export function buildImageConvertArguments(input: { source: string; output: string; mode: Exclude<ImageMode, 'orig'> }): string[] {
  const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', input.source, '-frames:v', '1']
  const width = input.mode === 's1280' ? 1280 : input.mode === 's640' ? 640 : null
  const filters: string[] = []
  // Never enlarge: a picture narrower than the limit keeps its own width.
  if (width !== null) filters.push(`scale='min(${width},iw)':-2:flags=lanczos`)
  // Transparent areas become white instead of black when the result has no transparency.
  if (input.mode !== 'png') filters.push('format=yuva444p,geq=lum=lum(X\\,Y)*alpha(X\\,Y)/255+255*(1-alpha(X\\,Y)/255):cb=cb(X\\,Y)*alpha(X\\,Y)/255+128*(1-alpha(X\\,Y)/255):cr=cr(X\\,Y)*alpha(X\\,Y)/255+128*(1-alpha(X\\,Y)/255):a=255,format=yuvj420p')
  if (filters.length > 0) args.push('-vf', filters.join(','))
  if (input.mode !== 'png') args.push('-q:v', '2')
  args.push(input.output)
  return args
}

/** Same arguments without the transparency flattening, used if the first conversion is refused. */
export function buildSimpleImageConvertArguments(input: { source: string; output: string; mode: Exclude<ImageMode, 'orig'> }): string[] {
  const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', input.source, '-frames:v', '1']
  const width = input.mode === 's1280' ? 1280 : input.mode === 's640' ? 640 : null
  if (width !== null) args.push('-vf', `scale='min(${width},iw)':-2:flags=lanczos`)
  if (input.mode !== 'png') args.push('-q:v', '2')
  args.push(input.output)
  return args
}

async function readBody(
  response: Response,
  signal: AbortSignal,
  onProgress: (received: number) => Promise<void>
): Promise<Buffer> {
  const chunks: Buffer[] = []
  let received = 0
  let lastReport = 0
  if (response.body === null) return Buffer.alloc(0)
  const reader = response.body.getReader()
  try {
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value))
      received += value.byteLength
      if (received > MAX_IMAGE_BYTES) throw new Error('This picture is too large to download.')
      if (received - lastReport >= 256 * 1024) {
        lastReport = received
        await onProgress(received)
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return Buffer.concat(chunks)
}

/**
 * Handles every picture download (a record whose address carries VELO's picture settings) and hands
 * anything else on to the normal download engines. A picture is fetched like the page itself would
 * fetch it (with the page as Referer), checked to really be a picture, optionally converted or
 * shrunk with FFmpeg, and saved under a name that matches its real type.
 */
export function createImageExecutor(inner: DownloadExecutor, options: ImageExecutorOptions): DownloadExecutor {
  return async (record, context) => {
    const job = readImageJob(record.sourceUrl)
    if (job === null) return inner(record, context)
    return downloadImage(record, job, context, options)
  }
}

async function downloadImage(
  record: Readonly<Parameters<DownloadExecutor>[0]>,
  job: NonNullable<ReturnType<typeof readImageJob>>,
  context: DownloadExecutionContext,
  options: ImageExecutorOptions
): Promise<DownloadExecutionResult> {
  const fileManager = options.fileManager
  const request = options.fetch ?? globalThis.fetch
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)])

  let paths = await fileManager.prepare(record.fileName, { filePath: record.filePath, partialPath: record.partialPath }, record.folder)
  await context.reportProgress({ receivedBytes: 0, totalBytes: record.totalBytes, filePath: paths.filePath, partialPath: paths.partialPath })

  try {
    const response = await request(job.url, { signal, headers: imageRequestHeaders(job.referer), redirect: 'follow' })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`The website refused the picture (HTTP ${response.status}).`)
    }
    const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10)
    const totalBytes = Number.isFinite(declared) && declared > 0 ? declared : record.totalBytes
    const bytes = await readBody(response, signal, (received) => context.reportProgress({ receivedBytes: received, totalBytes }))
    if (bytes.length === 0) throw new Error('The website sent an empty picture.')
    const original = detectImageExtension(bytes)
    if (original === null) throw new Error('The website did not send a picture. It may need you to be logged in.')

    let output: Buffer = bytes
    let extension: ImageExtension = original
    let warning: string | null = null

    if (job.mode !== 'orig') {
      const converted = await convert(bytes, original, job.mode, paths.partialPath, signal, options)
      if (converted.kind === 'done') {
        output = converted.bytes
        extension = job.mode === 'png' ? 'png' : 'jpg'
      } else {
        warning = converted.reason
      }
    }

    // The planned name may carry another extension than the real picture: save under the real one.
    const planned = parse(paths.filePath)
    if (planned.ext.slice(1).toLowerCase() !== extension) {
      await fileManager.removePartial(paths.partialPath).catch(() => undefined)
      paths = await fileManager.prepare(sanitizeDownloadFileName(`${parse(record.fileName).name}.${extension}`), undefined, record.folder, paths.filePath)
    }
    await context.reportProgress({
      receivedBytes: output.length,
      totalBytes: output.length,
      filePath: paths.filePath,
      partialPath: paths.partialPath,
      fileName: parse(paths.filePath).base,
      container: extension
    })
    signal.throwIfAborted()
    await writeFile(paths.partialPath, output)
    const finalPath = await fileManager.finalize(paths.partialPath, paths.filePath)
    return {
      filePath: finalPath,
      partialPath: null,
      receivedBytes: output.length,
      totalBytes: output.length,
      published: true,
      ...(warning === null ? {} : { warning })
    }
  } catch (error) {
    // Pause, cancel or closing the app keeps the (empty) slot so the download can start again; a real failure frees it.
    if (!context.signal.aborted) await fileManager.removePartial(paths.partialPath).catch(() => undefined)
    throw error
  }
}

type Conversion = { kind: 'done'; bytes: Buffer } | { kind: 'skipped'; reason: string }

async function convert(
  bytes: Buffer,
  original: ImageExtension,
  mode: Exclude<ImageMode, 'orig'>,
  partialPath: string,
  signal: AbortSignal,
  options: ImageExecutorOptions
): Promise<Conversion> {
  const keep = (why: string): Conversion => ({ kind: 'skipped', reason: `The picture was saved as it is: ${why}` })
  if (original === 'svg') return keep('a vector picture (SVG) cannot be converted.')
  const ffmpeg = options.resolve().ffmpegPath
  if (ffmpeg === null) return keep('FFmpeg is not installed. Run "npm run fetch-binaries" to enable converting.')

  const workDir = await options.fileManager.prepareWorkDirectory(partialPath)
  const run = options.run ?? runProcess
  const convertSignal = AbortSignal.any([signal, AbortSignal.timeout(CONVERT_TIMEOUT_MS)])
  const source = join(workDir, 'source-picture')
  const target = join(workDir, mode === 'png' ? 'converted.png' : 'converted.jpg')
  try {
    await writeFile(source, bytes)
    const attempts = [buildImageConvertArguments({ source, output: target, mode }), buildSimpleImageConvertArguments({ source, output: target, mode })]
    for (const args of attempts) {
      const outcome = await run({ executable: ffmpeg, args, env: { ...process.env }, signal: convertSignal })
      if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Stopped.')
      if (outcome.exitCode === 0 && !outcome.aborted) {
        const result = await readFile(target)
        if (result.length > 0) return { kind: 'done', bytes: result }
      }
      options.log?.(`image convert: ${outcome.stderrTail.slice(-200)}`)
    }
    return keep(`this ${original.toUpperCase()} could not be converted.`)
  } finally {
    await options.fileManager.removeWorkDirectory(partialPath).catch(() => undefined)
  }
}

