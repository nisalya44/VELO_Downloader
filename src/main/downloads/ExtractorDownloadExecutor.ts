import { readdir, rename, stat } from 'node:fs/promises'
import { basename, extname, join, parse } from 'node:path'
import type {
  DownloadExecutionContext,
  DownloadExecutionResult,
  DownloadExecutor,
  DownloadProgressUpdate
} from './DownloadManager.ts'
import type { DownloadRecord } from './DownloadTypes.ts'
import type { DownloadFileManager } from './DownloadFileManager.ts'
import { extractorEnvironment, type ResolvedExtractor } from '../extractor/binaries.ts'
import {
  buildDownloadArguments,
  ENGINE_MISSING_MESSAGE,
  friendlyYtDlpError,
  isFinalizingPostprocessor,
  OUTPUT_BASENAME,
  parseProgressLine,
  planFromRecord,
  ProgressAggregator,
  splitReferer
} from '../extractor/ytdlp.ts'
import { runProcess, type RunProcessOptions, type RunProcessResult } from '../extractor/ytdlpProcess.ts'

export interface ExtractorExecutorOptions {
  fileManager: DownloadFileManager
  resolve: () => ResolvedExtractor
  cacheDir: string
  checkpointIntervalMs?: number
  now?: () => number
  /** Injectable for tests. */
  run?: (options: RunProcessOptions) => Promise<RunProcessResult>
}

const DEFAULT_CHECKPOINT_INTERVAL_MS = 500
const FINAL_OUTPUT = new RegExp(`^${OUTPUT_BASENAME}\\.[A-Za-z0-9]{1,6}$`)
const FINALIZING_LINE = /^\[(Merger|ExtractAudio|VideoRemuxer|VideoConvertor|Fixup\w*)\]/

function assertHttpUrl(value: string): void {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('The download source is not a valid link.')
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    throw new Error('Only credential-free http and https links can be downloaded.')
  }
}

/**
 * Download executor backed by yt-dlp and FFmpeg. It handles YouTube and the many
 * other sites yt-dlp supports, plus HLS/DASH manifests.
 *
 * yt-dlp works in a private scratch directory beside the managed .part file. When it
 * finishes, the single finished file is moved over the .part placeholder and
 * published through DownloadFileManager.finalize(), which never overwrites an
 * existing file. Pause and shutdown stop yt-dlp but keep the scratch directory, so
 * resume continues from the partial data. Cancel deletes it.
 *
 * Nothing here uses cookies, logins or DRM-bypass options.
 */
export function createExtractorDownloadExecutor(options: ExtractorExecutorOptions): DownloadExecutor {
  const interval = options.checkpointIntervalMs ?? DEFAULT_CHECKPOINT_INTERVAL_MS
  if (!Number.isInteger(interval) || interval < 1) {
    throw new RangeError('checkpointIntervalMs must be a positive integer.')
  }
  return (record, context) => executeExtraction(record, context, options, interval)
}

async function executeExtraction(
  record: Readonly<DownloadRecord>,
  context: DownloadExecutionContext,
  options: ExtractorExecutorOptions,
  checkpointIntervalMs: number
): Promise<DownloadExecutionResult> {
  assertHttpUrl(record.sourceUrl)
  context.signal.throwIfAborted()

  const now = options.now ?? Date.now
  const run = options.run ?? runProcess
  const fileManager = options.fileManager

  const tools = options.resolve()
  if (tools.ytDlpPath === null) throw new Error(ENGINE_MISSING_MESSAGE)

  const plan = planFromRecord(record)
  if (plan.mode === 'audio' && tools.ffmpegPath === null) {
    throw new Error(friendlyYtDlpError('ffmpeg not found'))
  }

  let paths = await fileManager.prepare(record.fileName, {
    filePath: record.filePath,
    partialPath: record.partialPath
  }, record.folder)
  // The scratch directory is named after the original .part path and is cleaned up by that name.
  const scratchOwner = paths.partialPath
  const workDir = await fileManager.prepareWorkDirectory(scratchOwner)

  await context.reportProgress({
    receivedBytes: record.receivedBytes,
    totalBytes: record.totalBytes,
    filePath: paths.filePath,
    partialPath: paths.partialPath
  })

  const aggregator = new ProgressAggregator(record.totalBytes)
  let latest = aggregator.snapshot()
  let phase: 'downloading' | 'merging' = 'downloading'
  let lastReportAt = 0
  let reportChain: Promise<void> = Promise.resolve()
  let reportFailure: unknown = null

  const queueReport = (force: boolean): void => {
    const time = now()
    if (!force && time - lastReportAt < checkpointIntervalMs) return
    lastReportAt = time
    const update: DownloadProgressUpdate = {
      receivedBytes: latest.receivedBytes,
      totalBytes: latest.totalBytes,
      speedBytesPerSec: phase === 'merging' ? null : latest.speedBytesPerSec,
      etaSeconds: phase === 'merging' ? null : latest.etaSeconds,
      phase
    }
    reportChain = reportChain
      .then(() => context.reportProgress(update))
      .catch((error: unknown) => {
        reportFailure ??= error
      })
  }

  const enterMerging = (): void => {
    if (phase === 'merging') return
    phase = 'merging'
    queueReport(true)
  }

  const source = splitReferer(record.sourceUrl)
  const args = buildDownloadArguments({
    plan,
    url: source.url,
    referer: source.referer,
    workDir,
    cacheDir: options.cacheDir,
    jsRuntime: tools.jsRuntime,
    ffmpegPath: tools.ffmpegPath
  })

  let result: RunProcessResult
  try {
    result = await run({
      executable: tools.ytDlpPath,
      args,
      env: extractorEnvironment(tools.jsRuntime),
      signal: context.signal,
      onStdoutLine: (line) => {
        const event = parseProgressLine(line)
        if (event?.kind === 'download') {
          latest = aggregator.update(event)
          queueReport(false)
        } else if (event?.kind === 'postprocess') {
          if (event.status === 'started' && isFinalizingPostprocessor(event.postprocessor)) enterMerging()
        } else if (FINALIZING_LINE.test(line)) {
          enterMerging()
        }
      }
    })
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(ENGINE_MISSING_MESSAGE)
    }
    throw error
  }
  await reportChain

  if (result.aborted || context.signal.aborted) {
    const reason = context.signal.reason
    if (reason === 'cancel') {
      await fileManager.removeWorkDirectory(scratchOwner).catch(() => undefined)
      await fileManager.removePartial(paths.partialPath).catch(() => undefined)
    } else {
      await context.flushProgress({
        receivedBytes: latest.receivedBytes,
        totalBytes: latest.totalBytes,
        filePath: paths.filePath,
        partialPath: paths.partialPath,
        speedBytesPerSec: null,
        etaSeconds: null
      })
    }
    throw reason instanceof Error ? reason : new Error('Download stopped.')
  }

  if (result.exitCode !== 0) {
    await context.flushProgress({
      receivedBytes: latest.receivedBytes,
      totalBytes: latest.totalBytes,
      filePath: paths.filePath,
      partialPath: paths.partialPath,
      speedBytesPerSec: null,
      etaSeconds: null
    }).catch(() => undefined)
    throw new Error(friendlyYtDlpError(result.stderrTail))
  }
  if (reportFailure !== null) throw reportFailure

  const produced = await selectOutputFile(workDir, plan.extension)
  if (produced === null) {
    throw new Error('The extraction engine finished but did not produce a file.')
  }

  // Normally the planned type. If the site only offered another container, keep the real one.
  const producedExtension = extname(produced.name).slice(1).toLowerCase()
  if (producedExtension !== plan.extension && producedExtension !== extname(paths.filePath).slice(1).toLowerCase()) {
    const renamed = `${parse(paths.filePath).name}.${producedExtension}`
    await fileManager.removePartial(paths.partialPath)
    const corrected = await fileManager.prepare(renamed, undefined, record.folder, paths.filePath)
    await context.reportProgress({
      receivedBytes: produced.size,
      totalBytes: produced.size,
      filePath: corrected.filePath,
      partialPath: corrected.partialPath,
      fileName: basename(corrected.filePath),
      container: producedExtension,
      phase
    })
    paths = corrected
  }

  await rename(join(workDir, produced.name), paths.partialPath)
  const finalPath = await fileManager.finalize(paths.partialPath, paths.filePath)
  await fileManager.removeWorkDirectory(scratchOwner).catch(() => undefined)

  const size = (await stat(finalPath)).size
  return {
    filePath: finalPath,
    partialPath: null,
    receivedBytes: size,
    totalBytes: size
  }
}

async function selectOutputFile(
  workDir: string,
  expectedExtension: string
): Promise<{ name: string; size: number } | null> {
  const candidates: Array<{ name: string; size: number }> = []
  for (const name of await readdir(workDir)) {
    if (!FINAL_OUTPUT.test(name)) continue
    const info = await stat(join(workDir, name))
    if (info.isFile() && info.size > 0) candidates.push({ name, size: info.size })
  }
  if (candidates.length === 0) return null
  const expected = candidates.find((candidate) => candidate.name === `${OUTPUT_BASENAME}.${expectedExtension}`)
  return expected ?? candidates.sort((a, b) => b.size - a.size)[0] ?? null
}
