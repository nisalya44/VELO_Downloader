import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { failureHint, remuxTimeoutMs, replaceFile, savedNoun, STOPPED_NOTE } from '../src/main/downloads/postProcessing.ts'
// @ts-ignore
import { createCoverExecutor } from '../src/main/downloads/createCoverExecutor.ts'
// @ts-ignore
import { DownloadFileManager } from '../src/main/downloads/DownloadFileManager.ts'
// @ts-ignore
import { withCover } from '../src/main/extractor/thumbnails.ts'

const locked = () => Object.assign(new Error('operation not permitted'), { code: 'EPERM' })

test('savedNoun does not call an audio file a video', () => {
  assert.equal(savedNoun('.m4a'), 'audio file')
  assert.equal(savedNoun('.MP3'), 'audio file')
  assert.equal(savedNoun('.mp4'), 'video')
})

test('the re-write time limit grows with the size of the file', () => {
  assert.equal(remuxTimeoutMs(90_000, 0), 90_000)
  assert.equal(remuxTimeoutMs(90_000, undefined), 90_000)
  assert.equal(remuxTimeoutMs(90_000, 3 * 1024 * 1024), 91_000)
  assert.ok(remuxTimeoutMs(90_000, 2 * 1024 ** 3) > 600_000)
})

test('replaceFile retries while another program holds the file, then succeeds', async () => {
  let calls = 0
  const pauses: number[] = []
  await replaceFile('a', 'b', {
    rename: async () => { calls += 1; if (calls < 3) throw locked() },
    sleep: async (ms: number) => { pauses.push(ms) }
  })
  assert.equal(calls, 3)
  assert.equal(pauses.length, 2)
  assert.ok(pauses[1]! > pauses[0]!, 'the pauses grow')
})

test('replaceFile gives up after its retries and throws the last error', async () => {
  let calls = 0
  await assert.rejects(
    replaceFile('a', 'b', { delaysMs: [1, 1], rename: async () => { calls += 1; throw locked() }, sleep: async () => {} }),
    { code: 'EPERM' }
  )
  assert.equal(calls, 3)
})

test('replaceFile does not retry other errors or a stopped download', async () => {
  let calls = 0
  await assert.rejects(
    replaceFile('a', 'b', { rename: async () => { calls += 1; throw Object.assign(new Error('gone'), { code: 'ENOENT' }) }, sleep: async () => {} }),
    { code: 'ENOENT' }
  )
  assert.equal(calls, 1)
  calls = 0
  const stopped = new AbortController()
  stopped.abort()
  await assert.rejects(
    replaceFile('a', 'b', { signal: stopped.signal, rename: async () => { calls += 1; throw locked() }, sleep: async () => {} }),
    { code: 'EPERM' }
  )
  assert.equal(calls, 1)
})

test('failureHint names a locked file and stays silent otherwise', () => {
  assert.match(failureHint(locked()), /open in another program/)
  assert.equal(failureHint(new Error('boom')), '')
})

async function coverFixture(extension: string) {
  const directory = await mkdtemp(join(tmpdir(), 'velo-cover-'))
  const fileManager = new DownloadFileManager(directory)
  const media = join(await fileManager.getDirectory(), `Song${extension}`)
  await writeFile(media, 'media')
  const sourceUrl = withCover('https://www.youtube.com/watch?v=abcdefghijk', { url: 'https://i.example/c.jpg', width: 10, height: 10 } as never)
  return { directory, fileManager, media, sourceUrl }
}

const inner = (media: string) => async () => ({ filePath: media, receivedBytes: 5, totalBytes: 5 })

test('a stopped download keeps its file and is not blamed on the thumbnail', async () => {
  const { directory, fileManager, media, sourceUrl } = await coverFixture('.mp4')
  const controller = new AbortController()
  controller.abort('shutdown')
  const executor = createCoverExecutor(inner(media), {
    fileManager,
    resolve: () => ({ ytDlpPath: null, ffmpegPath: 'ffmpeg', jsRuntime: null }),
    fetch: (async () => { throw new Error('should not be asked') }) as typeof fetch
  })
  const result = await executor({ sourceUrl, container: 'mp4', resolution: null } as never, { signal: controller.signal, reportProgress: async () => {}, flushProgress: async () => {} })
  assert.equal(result.published, true)
  assert.equal(result.warning, STOPPED_NOTE)
  assert.doesNotMatch(result.warning ?? '', /thumbnail could not/)
  await rm(directory, { recursive: true, force: true })
})

test('stopping while the picture is being added is also reported as stopped', async () => {
  const { directory, fileManager, media, sourceUrl } = await coverFixture('.m4a')
  const controller = new AbortController()
  const executor = createCoverExecutor(inner(media), {
    fileManager,
    resolve: () => ({ ytDlpPath: null, ffmpegPath: 'ffmpeg', jsRuntime: null }),
    fetch: (async () => { controller.abort('shutdown'); throw new Error('aborted') }) as typeof fetch
  })
  const result = await executor({ sourceUrl, container: 'm4a', resolution: null } as never, { signal: controller.signal, reportProgress: async () => {}, flushProgress: async () => {} })
  assert.equal(result.published, true)
  assert.equal(result.warning, STOPPED_NOTE)
  await rm(directory, { recursive: true, force: true })
})

test('a real thumbnail failure still warns, and names an audio file correctly', async () => {
  const { directory, fileManager, media, sourceUrl } = await coverFixture('.m4a')
  const executor = createCoverExecutor(inner(media), {
    fileManager,
    resolve: () => ({ ytDlpPath: null, ffmpegPath: 'ffmpeg', jsRuntime: null }),
    fetch: (async () => new Response('nope', { status: 404 })) as typeof fetch
  })
  const result = await executor({ sourceUrl, container: 'm4a', resolution: null } as never, { signal: new AbortController().signal, reportProgress: async () => {}, flushProgress: async () => {} })
  assert.equal(result.published, true)
  assert.match(result.warning ?? '', /^The audio file was saved, but its thumbnail could not be added\.$/)
  await rm(directory, { recursive: true, force: true })
})
