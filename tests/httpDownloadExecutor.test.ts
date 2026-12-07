import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { test, type TestContext } from 'node:test'
import { DownloadFileManager } from '../src/main/downloads/DownloadFileManager.ts'
import {
  createHttpDownloadExecutor,
  type HttpDownloadExecutorOptions
} from '../src/main/downloads/HttpDownloadExecutor.ts'
import type {
  DownloadExecutionContext,
  DownloadProgressUpdate
} from '../src/main/downloads/DownloadManager.ts'
import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'

function makeRecord(overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  return {
    id: 'http-download-1',
    sourceUrl: 'https://cdn.example.test/video.bin',
    fileName: 'video.bin',
    filePath: null,
    partialPath: null,
    thumbnailUrl: null,
    resolution: null,
    container: 'bin',
    totalBytes: null,
    receivedBytes: 0,
    etag: null,
    lastModified: null,
    acceptRanges: null,
    status: 'downloading',
    errorMessage: null,
    createdAt: 1000,
    updatedAt: 1000,
    completedAt: null,
    ...overrides
  }
}

interface ProgressCapture {
  progress: DownloadProgressUpdate[]
  flushed: DownloadProgressUpdate[]
  context: DownloadExecutionContext
  controller: AbortController
}

function makeContext(
  onProgress?: (update: DownloadProgressUpdate, controller: AbortController) => void
): ProgressCapture {
  const controller = new AbortController()
  const progress: DownloadProgressUpdate[] = []
  const flushed: DownloadProgressUpdate[] = []
  const context: DownloadExecutionContext = {
    signal: controller.signal,
    reportProgress: async (update) => {
      progress.push({ ...update })
      onProgress?.(update, controller)
    },
    flushProgress: async (update) => {
      flushed.push({ ...update })
    }
  }
  return { progress, flushed, context, controller }
}

async function createFileManager(t: TestContext): Promise<DownloadFileManager> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'velo-http-download-'))
  t.after(async () => rm(directory, { recursive: true, force: true }))
  return new DownloadFileManager(directory)
}

function response(
  body: BodyInit | null,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(body, { status, headers })
}

function fetchMock(
  implementation: (url: string, init?: RequestInit) => Promise<Response>
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) =>
    implementation(String(input), init)) as typeof fetch
}

function requestHeaders(init?: RequestInit): Headers {
  return new Headers(init?.headers)
}

test('downloads a fresh HTTP resource and safely finalizes the partial file', async (t) => {
  const fileManager = await createFileManager(t)
  const capture = makeContext()
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const fetcher = fetchMock(async (url, init) => {
    calls.push({ url, init })
    return response('hello', 200, {
      'content-length': '5',
      etag: '"v1"',
      'accept-ranges': 'bytes'
    })
  })

  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher })
  const result = await executor(makeRecord(), capture.context)

  assert.equal(await readFile(result.filePath, 'utf8'), 'hello')
  assert.equal(result.receivedBytes, 5)
  assert.equal(result.totalBytes, 5)
  assert.equal(result.etag, '"v1"')
  assert.equal(result.acceptRanges, true)
  assert.equal(result.partialPath, null)
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.init?.redirect, 'manual')
  assert.equal(requestHeaders(calls[0]?.init).get('accept-encoding'), 'identity')
  assert.equal(requestHeaders(calls[0]?.init).get('authorization'), null)
  assert.equal(requestHeaders(calls[0]?.init).get('cookie'), null)
  assert.equal(capture.progress[0]?.receivedBytes, 0)
  assert.ok(capture.progress[0]?.filePath)
  assert.ok(capture.progress[0]?.partialPath)
})

test('resumes only with matching strong ETag, byte range and exact Content-Range', async (t) => {
  const fileManager = await createFileManager(t)
  const paths = await fileManager.prepare('video.bin')
  await writeFile(paths.partialPath, 'abcd')
  const capture = makeContext()
  let observedRange: string | null = null
  let observedIfRange: string | null = null
  const fetcher = fetchMock(async (_url, init) => {
    const headers = requestHeaders(init)
    observedRange = headers.get('range')
    observedIfRange = headers.get('if-range')
    return response('efghij', 206, {
      'content-length': '6',
      'content-range': 'bytes 4-9/10',
      etag: '"v1"'
    })
  })

  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher })
  const result = await executor(makeRecord({
    filePath: paths.filePath,
    partialPath: paths.partialPath,
    receivedBytes: 4,
    totalBytes: 10,
    etag: '"v1"',
    acceptRanges: true
  }), capture.context)

  assert.equal(observedRange, 'bytes=4-')
  assert.equal(observedIfRange, '"v1"')
  assert.equal(await readFile(result.filePath, 'utf8'), 'abcdefghij')
  assert.equal(result.receivedBytes, 10)
  assert.equal(result.acceptRanges, true)
})

test('restarts from zero when a resumed response has a different validator', async (t) => {
  const fileManager = await createFileManager(t)
  const paths = await fileManager.prepare('video.bin')
  await writeFile(paths.partialPath, 'old!')
  const capture = makeContext()
  const calls: Array<{ range: string | null; status: number }> = []
  const fetcher = fetchMock(async (_url, init) => {
    const range = requestHeaders(init).get('range')
    if (range) {
      calls.push({ range, status: 206 })
      return response('stale', 206, {
        'content-length': '5',
        'content-range': 'bytes 4-8/9',
        etag: '"v2"'
      })
    }
    calls.push({ range, status: 200 })
    return response('fresh-data', 200, { 'content-length': '10', etag: '"v2"' })
  })

  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher })
  const result = await executor(makeRecord({
    filePath: paths.filePath,
    partialPath: paths.partialPath,
    receivedBytes: 4,
    totalBytes: 9,
    etag: '"v1"',
    acceptRanges: true
  }), capture.context)

  assert.deepEqual(calls, [
    { range: 'bytes=4-', status: 206 },
    { range: null, status: 200 }
  ])
  assert.equal(await readFile(result.filePath, 'utf8'), 'fresh-data')
})

test('restarts from zero when If-Range receives a full 200 response', async (t) => {
  const fileManager = await createFileManager(t)
  const paths = await fileManager.prepare('video.bin')
  await writeFile(paths.partialPath, 'old-partial')
  const capture = makeContext()
  let requestCount = 0
  const fetcher = fetchMock(async (_url, init) => {
    requestCount += 1
    assert.equal(requestHeaders(init).get('range'), 'bytes=11-')
    return response('new-representation', 200, {
      'content-length': '18',
      etag: '"v2"'
    })
  })

  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher })
  const result = await executor(makeRecord({
    filePath: paths.filePath,
    partialPath: paths.partialPath,
    receivedBytes: 11,
    totalBytes: 20,
    etag: '"v1"',
    acceptRanges: true
  }), capture.context)

  assert.equal(requestCount, 1)
  assert.equal(await readFile(result.filePath, 'utf8'), 'new-representation')
  assert.equal(result.receivedBytes, 18)
})

test('does not attempt resume without a usable validator and truncates stale bytes', async (t) => {
  const fileManager = await createFileManager(t)
  const paths = await fileManager.prepare('video.bin')
  await writeFile(paths.partialPath, 'stale')
  const capture = makeContext()
  let rangeHeader: string | null = 'not-checked'
  const fetcher = fetchMock(async (_url, init) => {
    rangeHeader = requestHeaders(init).get('range')
    return response('replacement', 200, { 'content-length': '11' })
  })

  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher })
  const result = await executor(makeRecord({
    filePath: paths.filePath,
    partialPath: paths.partialPath,
    receivedBytes: 5,
    totalBytes: 10,
    acceptRanges: true
  }), capture.context)

  assert.equal(rangeHeader, null)
  assert.equal(await readFile(result.filePath, 'utf8'), 'replacement')
})

test('follows bounded HTTP redirects manually without sending cookies or authorization', async (t) => {
  const fileManager = await createFileManager(t)
  const capture = makeContext()
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const fetcher = fetchMock(async (url, init) => {
    calls.push({ url, init })
    if (calls.length === 1) {
      return response(null, 302, { location: '/media/final.bin' })
    }
    return response('redirected', 200, { 'content-length': '10' })
  })

  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher, maxRedirects: 2 })
  const result = await executor(makeRecord({ sourceUrl: 'https://cdn.example.test/start' }), capture.context)

  assert.equal(calls.length, 2)
  assert.equal(calls[1]?.url, 'https://cdn.example.test/media/final.bin')
  assert.equal(calls[0]?.init?.redirect, 'manual')
  assert.equal(requestHeaders(calls[1]?.init).get('cookie'), null)
  assert.equal(requestHeaders(calls[1]?.init).get('authorization'), null)
  assert.equal(await readFile(result.filePath, 'utf8'), 'redirected')
})

test('rejects HTTPS-to-HTTP redirect downgrade and removes fresh empty partial file', async (t) => {
  const fileManager = await createFileManager(t)
  const capture = makeContext()
  const fetcher = fetchMock(async () => response(null, 302, { location: 'http://insecure.example.test/file' }))
  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher })

  await assert.rejects(
    executor(makeRecord(), capture.context),
    /HTTPS-to-HTTP redirect downgrade/
  )
  assert.deepEqual(await readdir(await fileManager.getDirectory()), [])
})

test('rejects non-success HTTP responses and cleans up newly allocated empty partial files', async (t) => {
  const fileManager = await createFileManager(t)
  const capture = makeContext()
  const executor = createHttpDownloadExecutor({
    fileManager,
    fetch: fetchMock(async () => response('not found', 404))
  })

  await assert.rejects(executor(makeRecord(), capture.context), /HTTP status 404/)
  assert.deepEqual(await readdir(await fileManager.getDirectory()), [])
})

test('rejects unsupported content encodings before writing response bytes', async (t) => {
  const fileManager = await createFileManager(t)
  const capture = makeContext()
  const executor = createHttpDownloadExecutor({
    fileManager,
    fetch: fetchMock(async () => response('compressed', 200, {
      'content-length': '10',
      'content-encoding': 'gzip'
    }))
  })

  await assert.rejects(executor(makeRecord(), capture.context), /unsupported content encoding/)
  assert.deepEqual(await readdir(await fileManager.getDirectory()), [])
})

test('flushes actual bytes and validators when a transfer fails between checkpoints', async (t) => {
  const fileManager = await createFileManager(t)
  const capture = makeContext()
  const fetcher = fetchMock(async (_url, init) => {
    const signal = init?.signal
    let sent = false
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true
          controller.enqueue(new TextEncoder().encode('abc'))
        } else {
          controller.error(new Error('simulated connection drop'))
        }
      }
    })
    signal?.addEventListener('abort', () => undefined, { once: true })
    return new Response(stream, {
      status: 200,
      headers: { 'content-length': '10', etag: '"stable"', 'accept-ranges': 'bytes' }
    })
  })
  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher, checkpointBytes: 1000 })

  await assert.rejects(executor(makeRecord(), capture.context), /simulated connection drop/)
  assert.equal(capture.flushed.length, 1)
  assert.equal(capture.flushed[0]?.receivedBytes, 3)
  assert.equal(capture.flushed[0]?.etag, '"stable"')
  assert.equal(capture.flushed[0]?.acceptRanges, true)
  assert.ok(capture.flushed[0]?.partialPath)
  assert.equal(await fileManager.getPartialSize(capture.flushed[0]!.partialPath!), 3)
})

test('pause abort preserves and flushes the partial file', async (t) => {
  const fileManager = await createFileManager(t)
  let aborted = false
  const capture = makeContext((update, controller) => {
    if (update.receivedBytes > 0 && !aborted) {
      aborted = true
      controller.abort('pause')
    }
  })
  const fetcher = fetchMock(async (_url, init) => {
    const signal = init?.signal
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('part'))
        signal?.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true })
      }
    })
    return new Response(stream, {
      status: 200,
      headers: { 'content-length': '8', etag: '"pause-v1"', 'accept-ranges': 'bytes' }
    })
  })
  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher, checkpointBytes: 1 })

  await assert.rejects(executor(makeRecord(), capture.context))
  assert.equal(capture.flushed.length, 1)
  assert.equal(capture.flushed[0]?.receivedBytes, 4)
  assert.ok(capture.flushed[0]?.partialPath)
  assert.equal(await fileManager.getPartialSize(capture.flushed[0]!.partialPath!), 4)
})

test('cancel abort removes the partial file and does not flush resumable state', async (t) => {
  const fileManager = await createFileManager(t)
  let aborted = false
  const capture = makeContext((update, controller) => {
    if (update.receivedBytes > 0 && !aborted) {
      aborted = true
      controller.abort('cancel')
    }
  })
  const fetcher = fetchMock(async (_url, init) => {
    const signal = init?.signal
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('drop'))
        signal?.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true })
      }
    })
    return new Response(stream, {
      status: 200,
      headers: { 'content-length': '8' }
    })
  })
  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher, checkpointBytes: 1 })

  await assert.rejects(executor(makeRecord(), capture.context))
  assert.equal(capture.flushed.length, 0)
  const partialPath = capture.progress[0]?.partialPath
  assert.ok(partialPath)
  assert.equal(await fileManager.getPartialSize(partialPath!), null)
})

test('rejects a resumed 206 that does not cover the remaining representation', async (t) => {
  const fileManager = await createFileManager(t)
  const paths = await fileManager.prepare('video.bin')
  await writeFile(paths.partialPath, 'abcd')
  const capture = makeContext()
  let calls = 0
  const fetcher = fetchMock(async (_url, init) => {
    calls += 1
    if (requestHeaders(init).has('range')) {
      return response('ef', 206, {
        'content-length': '2',
        'content-range': 'bytes 4-5/10',
        etag: '"v1"'
      })
    }
    return response('abcdefghij', 200, { 'content-length': '10', etag: '"v1"' })
  })
  const executor = createHttpDownloadExecutor({ fileManager, fetch: fetcher })
  const result = await executor(makeRecord({
    filePath: paths.filePath,
    partialPath: paths.partialPath,
    receivedBytes: 4,
    totalBytes: 10,
    etag: '"v1"',
    acceptRanges: true
  }), capture.context)

  assert.equal(calls, 2)
  assert.equal(await readFile(result.filePath, 'utf8'), 'abcdefghij')
})

test('rejects invalid URL schemes and credential-bearing URLs', async (t) => {
  const fileManager = await createFileManager(t)
  const capture = makeContext()
  let calls = 0
  const executor = createHttpDownloadExecutor({
    fileManager,
    fetch: fetchMock(async () => {
      calls += 1
      return response('never', 200)
    })
  })

  await assert.rejects(executor(makeRecord({ sourceUrl: 'file:///etc/passwd' }), capture.context), /HTTP and HTTPS/)
  await assert.rejects(executor(makeRecord({ sourceUrl: 'https://user:pass@example.test/file' }), capture.context), /HTTP and HTTPS/)
  assert.equal(calls, 0)
})

// Keep this import referenced in source-level tests so option contract changes
// are caught by the project's TypeScript check.
const _optionsContract: HttpDownloadExecutorOptions | null = null
void _optionsContract
