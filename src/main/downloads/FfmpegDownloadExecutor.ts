import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DownloadExecutionContext, DownloadExecutionResult, DownloadExecutor } from './DownloadManager.ts'
import type { DownloadFileManager } from './DownloadFileManager.ts'
import type { ResolvedExtractor } from '../extractor/binaries.ts'
import { planFromRecord, splitReferer } from '../extractor/ytdlp.ts'
import { runProcess, type RunProcessOptions, type RunProcessResult } from '../extractor/ytdlpProcess.ts'
import { browserLikeUserAgent } from './fallbackFetch.ts'

/** Thrown when an engine cannot take the job at all. The engine chain moves on without complaint. */
export class EngineSkipped extends Error {}

export interface FfmpegExecutorOptions {
  fileManager: DownloadFileManager
  resolve: () => ResolvedExtractor
  now?: () => number
  /** Injectable for tests. */
  run?: (options: RunProcessOptions) => Promise<RunProcessResult>
}

const WORK_SUFFIX = '.ffwork'

export function buildFfmpegArguments(input: {
  url: string
  referer: string | null
  output: string
  /** Set to save only the sound track, in this format. */
  audio?: 'm4a' | 'mp3' | null
}): string[] {
  const args = [
    '-hide_banner', '-nostdin', '-y', '-loglevel', 'info', '-nostats', '-progress', 'pipe:1',
    // Only network and in-stream protocols. A hostile playlist must not be able to read local files.
    '-protocol_whitelist', 'http,https,tcp,tls,crypto,data',
    '-user_agent', browserLikeUserAgent()
  ]
  if (input.referer !== null) args.push('-headers', `Referer: ${input.referer}\r\n`)
  args.push('-i', input.url)
  if (input.audio === 'mp3') args.push('-vn', '-c:a', 'libmp3lame', '-q:a', '0')
  else if (input.audio === 'm4a') args.push('-vn', '-c:a', 'aac', '-b:a', '192k')
  else args.push('-c', 'copy')
  args.push(input.output)
  return args
}

function friendlyFfmpegError(tail: string): string {
  if (/\b(401|403)\b|Forbidden|Unauthorized/i.test(tail)) return 'The video server refused the request (HTTP 403).'
  if (/\b404\b|Not Found/i.test(tail)) return 'The video was not found on the server.'
  if (/Invalid data found|Unsupported|could not find codec/i.test(tail)) return 'This stream type is not supported.'
  return 'The stream could not be downloaded.'
}

/**
 * Download engine that uses FFmpeg alone, for HLS/DASH streams and as a last resort for plain files.
 * Video is copied without re-encoding; audio-only jobs encode the sound track. FFmpeg cannot resume, so a paused download restarts.
 */
export function createFfmpegDownloadExecutor(options: FfmpegExecutorOptions): DownloadExecutor {
  return (record, context) => execute(record, context, options)
}

async function execute(
  record: Readonly<Parameters<DownloadExecutor>[0]>,
  context: DownloadExecutionContext,
  options: FfmpegExecutorOptions
): Promise<DownloadExecutionResult> {
  const tools = options.resolve()
  if (tools.ffmpegPath === null) throw new EngineSkipped('FFmpeg is not available.')
  const plan = planFromRecord(record)
  const audio = plan.mode === 'audio' ? (plan.extension as 'm4a' | 'mp3') : null
  const { url, referer } = splitReferer(record.sourceUrl)
  const parsed = new URL(url)
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    throw new Error('Only credential-free http and https links can be downloaded.')
  }
  context.signal.throwIfAborted()

  const run = options.run ?? runProcess
  const now = options.now ?? Date.now
  const paths = await options.fileManager.prepare(record.fileName, {
    filePath: record.filePath,
    partialPath: record.partialPath
  }, record.folder)
  const workDir = `${paths.partialPath}${WORK_SUFFIX}`
  await rm(workDir, { recursive: true, force: true })
  await mkdir(workDir, { recursive: true })
  const output = join(workDir, `media.${plan.extension}`)
  const cleanup = async (): Promise<void> => {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }

  await context.reportProgress({
    receivedBytes: 0,
    totalBytes: record.totalBytes,
    filePath: paths.filePath,
    partialPath: paths.partialPath
  })

  let durationSeconds: number | null = null
  let size = 0
  let outSeconds = 0
  let lastReport = 0
  let lastSize = 0
  let lastTime = now()
  let reportChain: Promise<void> = Promise.resolve()

  const handleProgress = (line: string): void => {
    const [key, value] = line.split('=', 2)
    if (key === 'total_size') size = Number(value) || size
    else if (key === 'out_time_us') outSeconds = (Number(value) || 0) / 1_000_000
    else if (key === 'progress') {
      const time = now()
      if (value !== 'end' && time - lastReport < 500) return
      const seconds = Math.max((time - lastTime) / 1000, 0.001)
      const speed = (size - lastSize) / seconds
      lastReport = time
      lastTime = time
      lastSize = size
      const total =
        durationSeconds !== null && outSeconds > 0 ? Math.max(size, Math.round((size * durationSeconds) / outSeconds)) : null
      reportChain = reportChain
        .then(() => context.reportProgress({
          receivedBytes: size,
          totalBytes: total,
          speedBytesPerSec: speed > 0 ? speed : null,
          etaSeconds: total !== null && speed > 0 ? Math.max(0, Math.round((total - size) / speed)) : null
        }))
        .catch(() => undefined)
    }
  }

  let result: RunProcessResult
  try {
    result = await run({
      executable: tools.ffmpegPath,
      args: buildFfmpegArguments({ url, referer, output, audio }),
      env: { ...process.env },
      signal: context.signal,
      onStdoutLine: handleProgress,
      onStderrLine: (line) => {
        const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line)
        if (match && durationSeconds === null) {
          durationSeconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
        }
      }
    })
  } catch (error) {
    await cleanup()
    if (error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new EngineSkipped('FFmpeg could not be started.')
    }
    throw error
  }
  await reportChain

  if (result.aborted || context.signal.aborted) {
    await cleanup()
    if (context.signal.reason === 'cancel') await options.fileManager.removePartial(paths.partialPath).catch(() => undefined)
    const reason = context.signal.reason
    throw reason instanceof Error ? reason : new Error('Download stopped.')
  }
  if (result.exitCode !== 0) {
    await cleanup()
    throw new Error(friendlyFfmpegError(result.stderrTail))
  }

  const produced = await stat(output).catch(() => null)
  if (produced === null || produced.size === 0) {
    await cleanup()
    throw new Error('FFmpeg finished but did not produce a file.')
  }
  await rename(output, paths.partialPath)
  const finalPath = await options.fileManager.finalize(paths.partialPath, paths.filePath)
  await cleanup()
  const finalSize = (await stat(finalPath)).size
  return { filePath: finalPath, partialPath: null, receivedBytes: finalSize, totalBytes: finalSize }
}
