import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { test, type TestContext } from 'node:test'
import { DownloadFileManager } from '../src/main/downloads/DownloadFileManager.ts'
import { createHttpDownloadExecutor } from '../src/main/downloads/HttpDownloadExecutor.ts'
import type {
  DownloadExecutionContext,
  DownloadProgressUpdate
} from '../src/main/downloads/DownloadManager.ts'
import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'

function makeRecord(overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  return {
    id: 'verified-media-1',
    sourceUrl: 'https://media.example.test/no_input.mp3',
    fileName: 'no_input.mp3',
    filePath: null,
    partialPath: null,
    thumbnailUrl: null,
    resolution: null,
    container: 'mp3',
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

function makeContext(): { context: DownloadExecutionContext; progress: DownloadProgressUpdate[]; flushed: DownloadProgressUpdate[] } {
  const controller = new AbortController()
  const progress: DownloadProgressUpdate[] = []
  const flushed: DownloadProgressUpdate[] = []
  const context: DownloadExecutionContext = {
    signal: controller.signal,
    reportProgress: async (update) => { progress.push({ ...update }) },
    flushProgress: async (update) => { flushed.push({ ...update }) }
  }
  return { context, progress, flushed }
}

async function makeFileManager(t: TestContext): Promise<DownloadFileManager> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'velo-media-validation-'))
  t.after(async () => rm(directory, { recursive: true, force: true }))
  return new DownloadFileManager(directory)
}

function fetchMock(implementation: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => implementation(String(input), init)) as typeof fetch
}

function response(body: BodyInit | null, headers: Record<string, string>, status = 200): Response {
  return new Response(body, { status, headers })
}

const validMp3 = Buffer.from([
  0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0xff, 0xfb, 0x90, 0x64, 0x01, 0x02,
  0x03, 0x04, 0x05, 0x06, 0x07, 0x08
])

test('rejects an HTML response advertised from an .mp3 URL before saving it', async (t) => {
  const fileManager = await makeFileManager(t)
  const capture = makeContext()
  const executor = createHttpDownloadExecutor({
    fileManager,
    fetch: fetchMock(async () => response('<html>not media</html>', { 'content-type': 'text/html', 'content-length': '23' }))
  })

  await assert.rejects(executor(makeRecord(), capture.context), /instead of a MP3 media file/)
  const directory = await fileManager.getDirectory()
  const files = await import('node:fs/promises').then(({ readdir }) => readdir(directory))
  assert.deepEqual(files, [])
  assert.equal(capture.progress.length, 0)
})

test('rejects a misleading audio MIME type when the bytes are actually HTML', async (t) => {
  const fileManager = await makeFileManager(t)
  const capture = makeContext()
  const html = Buffer.from('<html><body>failure</body></html>')
  const executor = createHttpDownloadExecutor({
    fileManager,
    fetch: fetchMock(async () => response(html, { 'content-type': 'audio/mpeg', 'content-length': String(html.length) }))
  })

  await assert.rejects(executor(makeRecord(), capture.context), /recognizable MP3 file signature/)
  assert.equal(capture.flushed.length, 1)
  assert.equal(capture.flushed[0]?.receivedBytes, 0)
})

test('accepts valid ID3 MP3 bytes with a matching Content-Type', async (t) => {
  const fileManager = await makeFileManager(t)
  const capture = makeContext()
  const executor = createHttpDownloadExecutor({
    fileManager,
    fetch: fetchMock(async () => response(validMp3, {
      'content-type': 'audio/mpeg',
      'content-length': String(validMp3.length),
      etag: '"audio-v1"'
    }))
  })

  const result = await executor(makeRecord(), capture.context)
  assert.equal(result.receivedBytes, validMp3.length)
  assert.equal(await readFile(result.filePath, 'utf8'), validMp3.toString())
})

test('accepts valid media served as generic binary when the file signature matches', async (t) => {
  const fileManager = await makeFileManager(t)
  const capture = makeContext()
  const executor = createHttpDownloadExecutor({
    fileManager,
    fetch: fetchMock(async () => response(validMp3, {
      'content-type': 'application/octet-stream',
      'content-length': String(validMp3.length)
    }))
  })

  const result = await executor(makeRecord(), capture.context)
  assert.equal(result.receivedBytes, validMp3.length)
})

test('restarts from zero when a persisted partial file has no valid media signature', async (t) => {
  const fileManager = await makeFileManager(t)
  const paths = await fileManager.prepare('no_input.mp3')
  await writeFile(paths.partialPath, '<html>bad bytes</html>')
  const capture = makeContext()
  let rangeHeader: string | null = null
  const executor = createHttpDownloadExecutor({
    fileManager,
    fetch: fetchMock(async (_url, init) => {
      rangeHeader = new Headers(init?.headers).get('range')
      return response(validMp3, {
        'content-type': 'audio/mpeg',
        'content-length': String(validMp3.length),
        etag: '"audio-v2"'
      })
    })
  })

  const result = await executor(makeRecord({
    filePath: paths.filePath,
    partialPath: paths.partialPath,
    receivedBytes: Buffer.byteLength('<html>bad bytes</html>'),
    totalBytes: null,
    etag: '"audio-v1"',
    acceptRanges: true
  }), capture.context)

  assert.equal(rangeHeader, null)
  assert.equal(result.receivedBytes, validMp3.length)
  assert.equal(await readFile(result.filePath, 'utf8'), validMp3.toString())
})

test('does not impose a minimum byte threshold on valid short media', async (t) => {
  const fileManager = await makeFileManager(t)
  const capture = makeContext()
  const shortValidMp3 = validMp3.subarray(0, 16)
  const executor = createHttpDownloadExecutor({
    fileManager,
    fetch: fetchMock(async () => response(shortValidMp3, {
      'content-type': 'audio/mpeg',
      'content-length': String(shortValidMp3.length)
    }))
  })

  const result = await executor(makeRecord(), capture.context)
  assert.equal(result.receivedBytes, 16)
})
