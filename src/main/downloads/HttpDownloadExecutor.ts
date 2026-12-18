import { constants as fsConstants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import type {
  DownloadExecutionContext,
  DownloadExecutionResult,
  DownloadExecutor,
  DownloadProgressUpdate
} from './DownloadManager.ts'
import type { DownloadRecord } from './DownloadTypes.ts'
import { DownloadFileManager } from './DownloadFileManager.ts'
import {
  getMediaFileSpecification,
  validateMediaContentType,
  validateMediaFilePrefix
} from './MediaFileValidation.ts'
import { splitReferer } from '../extractor/ytdlp.ts'
import { withRefererFetch } from './fallbackFetch.ts'

export interface HttpDownloadExecutorOptions {
  fileManager: DownloadFileManager
  /** Injectable for deterministic tests. Defaults to the Node.js global fetch. */
  fetch?: typeof fetch
  maxRedirects?: number
  checkpointBytes?: number
  checkpointIntervalMs?: number
  now?: () => number
}

interface ResumeValidator {
  kind: 'etag' | 'last-modified'
  value: string
}

interface ResponseMetadata {
  totalBytes: number | null
  etag: string | null
  lastModified: string | null
  acceptRanges: boolean | null
}

interface ContentRange {
  start: number
  end: number
  totalBytes: number | null
}

interface SelectedResponse {
  response: Response
  baseBytes: number
  metadata: ResponseMetadata
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const DEFAULT_MAX_REDIRECTS = 10
const DEFAULT_CHECKPOINT_BYTES = 16 * 1024 * 1024
const DEFAULT_CHECKPOINT_INTERVAL_MS = 1000

/**
 * Creates a direct HTTP/HTTPS download executor for DownloadManager.
 *
 * This executor does not use browser sessions, cookies, authorization headers,
 * yt-dlp, or protected-media extraction. It downloads only a directly
 * accessible HTTP(S) resource supplied in the private DownloadRecord.
 */
export function createHttpDownloadExecutor(options: HttpDownloadExecutorOptions): DownloadExecutor {
  const fetcher = options.fetch ?? globalThis.fetch
  if (typeof fetcher !== 'function') throw new TypeError('A Fetch implementation is required.')

  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
  const checkpointBytes = options.checkpointBytes ?? DEFAULT_CHECKPOINT_BYTES
  const checkpointIntervalMs = options.checkpointIntervalMs ?? DEFAULT_CHECKPOINT_INTERVAL_MS
  const now = options.now ?? Date.now

  assertPositiveInteger(maxRedirects, 'maxRedirects', true)
  assertPositiveInteger(checkpointBytes, 'checkpointBytes')
  assertPositiveInteger(checkpointIntervalMs, 'checkpointIntervalMs')

  return async (record, context) => {
    // A stored Referer (kept in the source URL's fragment) is sent with every request.
    const { url, referer } = splitReferer(record.sourceUrl)
    return executeDownload(
      referer === null ? record : { ...record, sourceUrl: url },
      context,
      options.fileManager,
      referer === null ? fetcher : withRefererFetch(fetcher, referer),
      { maxRedirects, checkpointBytes, checkpointIntervalMs, now }
    )
  }
}

async function executeDownload(
  record: Readonly<DownloadRecord>,
  context: DownloadExecutionContext,
  fileManager: DownloadFileManager,
  fetcher: typeof fetch,
  options: Required<Pick<HttpDownloadExecutorOptions,
    'maxRedirects' | 'checkpointBytes' | 'checkpointIntervalMs' | 'now'>>
): Promise<DownloadExecutionResult> {
  assertHttpUrl(record.sourceUrl)
  context.signal.throwIfAborted()

  const paths = await fileManager.prepare(record.fileName, {
    filePath: record.filePath,
    partialPath: record.partialPath
  }, record.folder)
  const mediaSpecification = getMediaFileSpecification(record.fileName)

  let partialSize = await fileManager.getPartialSize(paths.partialPath)
  if (partialSize === null) partialSize = 0

  // Never append to a saved partial unless its existing header matches the
  // media extension. An unverified partial is safely restarted from byte zero.
  if (partialSize > 0 && mediaSpecification !== null) {
    const existingPrefix = await readPartialPrefix(paths.partialPath, mediaSpecification.probeBytes)
    const prefixValidation = validateMediaFilePrefix(record.fileName, existingPrefix)
    if (!prefixValidation.valid) {
      await fileManager.truncatePartial(paths.partialPath)
      partialSize = 0
    }
  }

  const persistedBytesMatch = partialSize === record.receivedBytes
  const validator = selectResumeValidator(record)
  const canResume =
    persistedBytesMatch &&
    partialSize > 0 &&
    record.totalBytes !== partialSize &&
    record.acceptRanges === true &&
    validator !== null

  let baseBytes = canResume ? partialSize : 0
  if (!canResume && partialSize > 0) {
    await fileManager.truncatePartial(paths.partialPath)
    partialSize = 0
  }

  let selected: SelectedResponse
  try {
    if (canResume && validator) {
      selected = await selectResumedOrFreshResponse(
        record,
        validator,
        baseBytes,
        fetcher,
        context.signal,
        options.maxRedirects
      )
      if (selected.baseBytes === 0 && baseBytes > 0) {
        await fileManager.truncatePartial(paths.partialPath)
        baseBytes = 0
      }
    } else {
      selected = await requestFreshResponse(record.sourceUrl, fetcher, context.signal, options.maxRedirects)
    }
  } catch (error) {
    if (record.partialPath === null) {
      await fileManager.removePartial(paths.partialPath).catch(() => undefined)
    }
    throw error
  }

  const { response, metadata } = selected
  baseBytes = selected.baseBytes

  const contentTypeValidation = validateMediaContentType(
    record.fileName,
    response.headers.get('content-type')
  )
  if (!contentTypeValidation.valid) {
    await cancelResponse(response)
    if (record.partialPath === null) {
      await fileManager.removePartial(paths.partialPath).catch(() => undefined)
    }
    throw new Error(contentTypeValidation.reason ?? 'The server response is not the expected media type.')
  }

  const initialUpdate: DownloadProgressUpdate = {
    receivedBytes: baseBytes,
    totalBytes: metadata.totalBytes,
    etag: metadata.etag,
    lastModified: metadata.lastModified,
    acceptRanges: metadata.acceptRanges,
    filePath: paths.filePath,
    partialPath: paths.partialPath
  }
  try {
    await context.reportProgress(initialUpdate)
  } catch (error) {
    if (record.partialPath === null) {
      await fileManager.removePartial(paths.partialPath).catch(() => undefined)
    }
    throw error
  }

  let handle: FileHandle | null = null
  const activeMetadata = metadata
  let receivedBytes = baseBytes
  let latestSpeed: number | null = null
  let latestEta: number | null = null
  let bytesAtLastCheckpoint = receivedBytes
  let timeAtLastCheckpoint = options.now()

  try {
    context.signal.throwIfAborted()
    handle = await openPartialForAppend(paths.partialPath)

    let signatureVerified = mediaSpecification === null || baseBytes > 0
    let pendingPrefix = Buffer.alloc(0)

    if (response.body) {
      for await (const chunkValue of response.body as unknown as AsyncIterable<Uint8Array>) {
        context.signal.throwIfAborted()
        const chunk = Buffer.from(chunkValue)

        if (!signatureVerified && mediaSpecification !== null) {
          const needed = Math.max(0, mediaSpecification.probeBytes - pendingPrefix.byteLength)
          const prefixPart = chunk.subarray(0, needed)
          pendingPrefix = Buffer.concat([pendingPrefix, prefixPart])

          if (pendingPrefix.byteLength < mediaSpecification.probeBytes) {
            continue
          }

          const prefixValidation = validateMediaFilePrefix(record.fileName, pendingPrefix)
          if (!prefixValidation.valid) {
            throw new Error(prefixValidation.reason ?? 'The response is not a valid media file.')
          }

          signatureVerified = true
          await writeAll(handle, pendingPrefix)
          receivedBytes += pendingPrefix.byteLength

          const remainder = chunk.subarray(prefixPart.byteLength)
          if (remainder.byteLength > 0) {
            await writeAll(handle, remainder)
            receivedBytes += remainder.byteLength
          }
        } else {
          await writeAll(handle, chunk)
          receivedBytes += chunk.byteLength
        }

        const currentTime = options.now()
        const elapsed = Math.max(0, currentTime - timeAtLastCheckpoint)
        const bytesSinceCheckpoint = receivedBytes - bytesAtLastCheckpoint
        if (bytesSinceCheckpoint >= options.checkpointBytes || elapsed >= options.checkpointIntervalMs) {
          await handle.sync()
          const metrics = calculateMetrics(
            receivedBytes,
            metadata.totalBytes,
            bytesAtLastCheckpoint,
            elapsed
          )
          latestSpeed = metrics.speedBytesPerSec
          latestEta = metrics.etaSeconds
          await context.reportProgress({
            receivedBytes,
            totalBytes: metadata.totalBytes,
            etag: metadata.etag,
            lastModified: metadata.lastModified,
            acceptRanges: metadata.acceptRanges,
            speedBytesPerSec: latestSpeed,
            etaSeconds: latestEta
          })
          bytesAtLastCheckpoint = receivedBytes
          timeAtLastCheckpoint = currentTime
        }
      }
    }

    if (!signatureVerified) {
      const prefixValidation = validateMediaFilePrefix(record.fileName, pendingPrefix)
      throw new Error(prefixValidation.reason ?? 'The response ended before its media signature could be verified.')
    }

    context.signal.throwIfAborted()
    await handle.sync()
    await handle.close()
    handle = null

    if (metadata.totalBytes !== null && receivedBytes !== metadata.totalBytes) {
      throw new Error('The server response ended before the expected number of bytes was received.')
    }

    await context.reportProgress({
      receivedBytes,
      totalBytes: metadata.totalBytes,
      etag: metadata.etag,
      lastModified: metadata.lastModified,
      acceptRanges: metadata.acceptRanges,
      speedBytesPerSec: latestSpeed,
      etaSeconds: 0
    })

    const finalPath = await fileManager.finalize(paths.partialPath, paths.filePath)
    return {
      filePath: finalPath,
      partialPath: null,
      receivedBytes,
      totalBytes: metadata.totalBytes,
      etag: metadata.etag,
      lastModified: metadata.lastModified,
      acceptRanges: metadata.acceptRanges
    }
  } catch (error) {
    if (handle) {
      await handle.sync().catch(() => undefined)
      await handle.close().catch(() => undefined)
      handle = null
    }

    const actualSize = await fileManager.getPartialSize(paths.partialPath).catch(() => null)
    const stopReason = context.signal.aborted ? context.signal.reason : null

    if (stopReason === 'pause' || stopReason === 'shutdown') {
      await context.flushProgress({
        receivedBytes: actualSize ?? 0,
        totalBytes: activeMetadata.totalBytes,
        etag: activeMetadata.etag,
        lastModified: activeMetadata.lastModified,
        acceptRanges: activeMetadata.acceptRanges,
        filePath: paths.filePath,
        partialPath: paths.partialPath,
        speedBytesPerSec: null,
        etaSeconds: null
      })
    } else if (stopReason === 'cancel') {
      await fileManager.removePartial(paths.partialPath)
    } else {
      // Preserve bytes written since the last periodic checkpoint. This makes
      // a retry/restart reconcile against the actual file length, not a stale
      // persisted byte count.
      await context.flushProgress({
        receivedBytes: actualSize ?? 0,
        totalBytes: activeMetadata.totalBytes,
        etag: activeMetadata.etag,
        lastModified: activeMetadata.lastModified,
        acceptRanges: activeMetadata.acceptRanges,
        filePath: paths.filePath,
        partialPath: paths.partialPath,
        speedBytesPerSec: null,
        etaSeconds: null
      }).catch(() => undefined)
    }
    throw error
  } finally {
    if (handle) await handle.close().catch(() => undefined)
    await response.body?.cancel().catch(() => undefined)
  }
}

async function selectResumedOrFreshResponse(
  record: Readonly<DownloadRecord>,
  validator: ResumeValidator,
  receivedBytes: number,
  fetcher: typeof fetch,
  signal: AbortSignal,
  maxRedirects: number
): Promise<SelectedResponse> {
  const headers = new Headers({
    accept: '*/*',
    'accept-encoding': 'identity',
    range: `bytes=${receivedBytes}-`,
    'if-range': validator.value
  })
  const ranged = await fetchFollowingRedirects(record.sourceUrl, headers, fetcher, signal, maxRedirects)
  const response = ranged.response

  if (response.status === 200) {
    // A compliant If-Range fallback returns the complete current representation.
    // It is safe to use this body only after the caller truncates the old partial.
    return {
      response,
      baseBytes: 0,
      metadata: metadataFromFullResponse(response)
    }
  }

  if (response.status === 206) {
    const range = parseContentRange(response.headers.get('content-range'))
    const identityMatches = responseValidatorMatches(response, validator)
    const contentLength = parseByteCount(response.headers.get('content-length'))
    const lengthMatches = contentLength === null || (range !== null && contentLength === range.end - range.start + 1)
    const valid =
      range !== null &&
      range.start === receivedBytes &&
      (range.totalBytes === null || range.end === range.totalBytes - 1) &&
      (record.totalBytes === null || range.totalBytes === null || range.totalBytes === record.totalBytes) &&
      identityMatches &&
      lengthMatches &&
      isIdentityEncoding(response)

    if (valid && range) {
      return {
        response,
        baseBytes: receivedBytes,
        metadata: {
          totalBytes: range.totalBytes,
          etag: response.headers.get('etag'),
          lastModified: response.headers.get('last-modified'),
          // A valid 206 response proves byte-range support even when this header is omitted.
          acceptRanges: true
        }
      }
    }

    await cancelResponse(response)
    return requestFreshResponse(record.sourceUrl, fetcher, signal, maxRedirects)
  }

  if (response.status === 416) {
    await cancelResponse(response)
    return requestFreshResponse(record.sourceUrl, fetcher, signal, maxRedirects)
  }

  throw httpStatusError(response.status)
}

async function requestFreshResponse(
  sourceUrl: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
  maxRedirects: number
): Promise<SelectedResponse> {
  const response = await fetchFollowingRedirects(
    sourceUrl,
    new Headers({ accept: '*/*', 'accept-encoding': 'identity' }),
    fetcher,
    signal,
    maxRedirects
  )

  if (response.response.status !== 200) {
    await cancelResponse(response.response)
    throw httpStatusError(response.response.status)
  }
  if (!isIdentityEncoding(response.response)) {
    await cancelResponse(response.response)
    throw new Error('The server returned an unsupported content encoding for a byte-safe download.')
  }

  return {
    response: response.response,
    baseBytes: 0,
    metadata: metadataFromFullResponse(response.response)
  }
}

async function fetchFollowingRedirects(
  sourceUrl: string,
  headers: Headers,
  fetcher: typeof fetch,
  signal: AbortSignal,
  maxRedirects: number
): Promise<{ response: Response; finalUrl: string }> {
  let current = new URL(sourceUrl)
  assertHttpUrl(current.href)

  for (let redirects = 0; ; redirects += 1) {
    signal.throwIfAborted()
    const response = await fetcher(current.href, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal
    })

    if (!REDIRECT_STATUSES.has(response.status)) {
      return { response, finalUrl: current.href }
    }

    if (redirects >= maxRedirects) {
      await cancelResponse(response)
      throw new Error('The download exceeded the maximum number of HTTP redirects.')
    }

    const location = response.headers.get('location')
    await cancelResponse(response)
    if (!location) throw new Error('The server returned a redirect without a Location header.')

    const next = new URL(location, current)
    assertHttpUrl(next.href)
    if (current.protocol === 'https:' && next.protocol !== 'https:') {
      throw new Error('The download refused an HTTPS-to-HTTP redirect downgrade.')
    }
    current = next
  }
}

function metadataFromFullResponse(response: Response): ResponseMetadata {
  return {
    totalBytes: parseByteCount(response.headers.get('content-length')),
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified'),
    acceptRanges: parseAcceptRanges(response.headers.get('accept-ranges'))
  }
}

function parseAcceptRanges(value: string | null): boolean | null {
  if (value === null) return null
  return value.split(',').some((part) => part.trim().toLowerCase() === 'bytes')
}

function parseByteCount(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

function parseContentRange(value: string | null): ContentRange | null {
  if (value === null) return null
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(value.trim())
  if (!match) return null

  const start = Number(match[1])
  const end = Number(match[2])
  const totalBytes = match[3] === '*' ? null : Number(match[3])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) return null
  if (totalBytes !== null && (!Number.isSafeInteger(totalBytes) || totalBytes <= end)) return null
  return { start, end, totalBytes }
}

function selectResumeValidator(record: Readonly<DownloadRecord>): ResumeValidator | null {
  const etag = record.etag
  if (
    etag !== null &&
    etag.length >= 2 &&
    etag.startsWith('"') &&
    etag.endsWith('"') &&
    !/^W\//i.test(etag) &&
    !/[\r\n]/.test(etag)
  ) {
    return { kind: 'etag', value: etag }
  }

  const lastModified = record.lastModified
  if (lastModified !== null && !/[\r\n]/.test(lastModified) && Number.isFinite(Date.parse(lastModified))) {
    return { kind: 'last-modified', value: lastModified }
  }
  return null
}

function responseValidatorMatches(response: Response, validator: ResumeValidator): boolean {
  const value = validator.kind === 'etag'
    ? response.headers.get('etag')
    : response.headers.get('last-modified')
  return value === validator.value
}

function isIdentityEncoding(response: Response): boolean {
  const encoding = response.headers.get('content-encoding')
  return encoding === null || encoding.trim().toLowerCase() === 'identity'
}

function assertHttpUrl(value: string): void {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('The download URL is invalid.')
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
    throw new Error('Only credential-free HTTP and HTTPS download URLs are supported.')
  }
}

function calculateMetrics(
  receivedBytes: number,
  totalBytes: number | null,
  previousBytes: number,
  elapsedMs: number
): { speedBytesPerSec: number | null; etaSeconds: number | null } {
  if (elapsedMs <= 0) return { speedBytesPerSec: null, etaSeconds: null }
  const speedBytesPerSec = Math.max(0, ((receivedBytes - previousBytes) * 1000) / elapsedMs)
  const etaSeconds = totalBytes === null || speedBytesPerSec <= 0
    ? null
    : Math.max(0, Math.ceil((totalBytes - receivedBytes) / speedBytesPerSec))
  return { speedBytesPerSec, etaSeconds }
}

async function readPartialPrefix(partialPath: string, length: number): Promise<Buffer> {
  const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0
  const handle = await open(partialPath, fsConstants.O_RDONLY | noFollow)
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error('The partial download path is not a regular file.')
    const buffer = Buffer.alloc(length)
    const result = await handle.read(buffer, 0, length, 0)
    return buffer.subarray(0, result.bytesRead)
  } finally {
    await handle.close()
  }
}

async function openPartialForAppend(partialPath: string): Promise<FileHandle> {
  const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0
  const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND | noFollow
  const handle = await open(partialPath, flags, 0o600)
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error('The partial download path is not a regular file.')
    return handle
  } catch (error) {
    await handle.close().catch(() => undefined)
    throw error
  }
}

async function writeAll(handle: FileHandle, buffer: Buffer): Promise<void> {
  let offset = 0
  while (offset < buffer.byteLength) {
    const result = await handle.write(buffer, offset, buffer.byteLength - offset, null)
    if (result.bytesWritten <= 0) throw new Error('The partial download file could not accept more data.')
    offset += result.bytesWritten
  }
}

async function cancelResponse(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined)
}

function httpStatusError(status: number): Error {
  return new Error(`The download server returned HTTP status ${status}.`)
}

function assertPositiveInteger(value: number, name: string, allowZero = false): void {
  if (!Number.isInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new RangeError(`${name} must be a ${allowZero ? 'non-negative' : 'positive'} integer.`)
  }
}
