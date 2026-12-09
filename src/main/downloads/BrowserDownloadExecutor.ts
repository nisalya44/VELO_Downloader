import { stat, writeFile } from 'node:fs/promises'
import type { DownloadExecutionContext, DownloadExecutionResult, DownloadExecutor } from './DownloadManager.ts'
import type { DownloadFileManager } from './DownloadFileManager.ts'
import { splitReferer } from '../extractor/ytdlp.ts'

/** The small part of Electron's DownloadItem that this module needs. */
export interface BrowserDownloadItem {
  getURLChain(): string[]
  getTotalBytes(): number
  getReceivedBytes(): number
  setSavePath(path: string): void
  cancel(): void
  on(event: 'updated', listener: (event: unknown, state: string) => void): unknown
  once(event: 'done', listener: (event: unknown, state: string) => void): unknown
}

const START_TIMEOUT_MS = 60_000

function canonical(url: string): string {
  try {
    return new URL(url).toString()
  } catch {
    return url
  }
}

/**
 * Starts downloads in VELO's browser engine and hands the resulting item to the waiting executor.
 * The browser engine is the one client that servers which guard their video files always accept:
 * it has the real browser identity, connection fingerprint and cookies.
 */
export class BrowserDownloadBroker {
  private readonly pending = new Map<string, (item: BrowserDownloadItem) => void>()

  private readonly startDownload: (url: string, headers: Record<string, string>) => void

  constructor(startDownload: (url: string, headers: Record<string, string>) => void) {
    this.startDownload = startDownload
  }

  /** Called for every session download. True when VELO started it, so it must not be refused. */
  claim(item: BrowserDownloadItem): boolean {
    const first = item.getURLChain()[0]
    if (first === undefined) return false
    const key = canonical(first)
    const handler = this.pending.get(key)
    if (handler === undefined) return false
    this.pending.delete(key)
    handler(item)
    return true
  }

  request(url: string, headers: Record<string, string>, onItem: (item: BrowserDownloadItem) => void): () => void {
    const key = canonical(url)
    this.pending.set(key, onItem)
    this.startDownload(key, headers)
    return () => {
      if (this.pending.get(key) === onItem) this.pending.delete(key)
    }
  }
}

export interface BrowserExecutorOptions {
  fileManager: DownloadFileManager
  broker: BrowserDownloadBroker
  now?: () => number
  startTimeoutMs?: number
}

/**
 * Download executor that lets the browser engine fetch one plain media file.
 * Used when a server refuses VELO's own downloader. Progress, cancel and finalize behave like the
 * other executors; a paused download restarts from the beginning when resumed.
 */
export function createBrowserDownloadExecutor(options: BrowserExecutorOptions): DownloadExecutor {
  return (record, context) => execute(record, context, options)
}

async function execute(
  record: Readonly<Parameters<DownloadExecutor>[0]>,
  context: DownloadExecutionContext,
  options: BrowserExecutorOptions
): Promise<DownloadExecutionResult> {
  const now = options.now ?? Date.now
  const { url, referer } = splitReferer(record.sourceUrl)
  const parsed = new URL(url)
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    throw new Error('Only credential-free http and https links can be downloaded.')
  }
  context.signal.throwIfAborted()

  const paths = await options.fileManager.prepare(record.fileName, {
    filePath: record.filePath,
    partialPath: record.partialPath
  }, record.folder)
  // The browser engine creates the file itself; start from an empty slot.
  await options.fileManager.removePartial(paths.partialPath)
  await context.reportProgress({
    receivedBytes: 0,
    totalBytes: record.totalBytes,
    filePath: paths.filePath,
    partialPath: paths.partialPath
  })

  let lastReceived = 0
  let lastTime = now()
  let lastReport = 0
  let total: number | null = record.totalBytes
  let received = 0

  await new Promise<void>((resolve, reject) => {
    let active: BrowserDownloadItem | null = null
    let finished = false
    const finish = (action: () => void): void => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      context.signal.removeEventListener('abort', onAbort)
      action()
    }
    const onAbort = (): void => {
      active?.cancel()
      finish(() => reject(context.signal.reason instanceof Error ? context.signal.reason : new Error('Download stopped.')))
    }
    const timer = setTimeout(() => {
      forget()
      finish(() => reject(new Error('The browser engine did not start the download.')))
    }, options.startTimeoutMs ?? START_TIMEOUT_MS)

    const headers: Record<string, string> = {}
    if (referer !== null) headers.Referer = referer
    const forget = options.broker.request(url, headers, (item) => {
      active = item
      clearTimeout(timer)
      item.setSavePath(paths.partialPath)
      if (context.signal.aborted) {
        onAbort()
        return
      }
      item.on('updated', (_event, state) => {
        if (state !== 'progressing' || finished) return
        received = item.getReceivedBytes()
        const reported = item.getTotalBytes()
        total = reported > 0 ? reported : total
        const time = now()
        if (time - lastReport < 500) return
        const seconds = Math.max((time - lastTime) / 1000, 0.001)
        const speed = (received - lastReceived) / seconds
        lastReceived = received
        lastTime = time
        lastReport = time
        void context.reportProgress({
          receivedBytes: received,
          totalBytes: total,
          speedBytesPerSec: speed > 0 ? speed : null,
          etaSeconds: total !== null && speed > 0 ? Math.max(0, Math.round((total - received) / speed)) : null
        }).catch(() => undefined)
      })
      item.once('done', (_event, state) => {
        received = item.getReceivedBytes()
        if (state === 'completed') finish(resolve)
        else if (context.signal.aborted) onAbort()
        else finish(() => reject(new Error('The video server did not allow the download, or the connection was lost.')))
      })
    })
    context.signal.addEventListener('abort', onAbort, { once: true })
  }).catch(async (error: unknown) => {
    if (context.signal.aborted && context.signal.reason === 'cancel') {
      await options.fileManager.removePartial(paths.partialPath).catch(() => undefined)
    } else {
      await options.fileManager.removePartial(paths.partialPath).catch(() => undefined)
      await writeFile(paths.partialPath, '', { flag: 'a', mode: 0o600 }).catch(() => undefined)
      await context.flushProgress({
        receivedBytes: 0,
        totalBytes: total,
        filePath: paths.filePath,
        partialPath: paths.partialPath,
        speedBytesPerSec: null,
        etaSeconds: null
      }).catch(() => undefined)
    }
    throw error
  })

  const size = (await stat(paths.partialPath)).size
  if (size === 0) throw new Error('The browser engine finished but saved no data.')
  const finalPath = await options.fileManager.finalize(paths.partialPath, paths.filePath)
  return { filePath: finalPath, partialPath: null, receivedBytes: size, totalBytes: size }
}
