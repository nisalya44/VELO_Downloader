import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { isCaptionFileUrl, mergeCaptions, readCaptions, siteCaptions, withCaptions } from '../src/main/extractor/captions.ts'
// @ts-ignore
import { splitReferer, withReferer } from '../src/main/extractor/ytdlp.ts'
// @ts-ignore
import { createCaptionExecutor } from '../src/main/downloads/createCaptionExecutor.ts'
// @ts-ignore
import { DownloadFileManager } from '../src/main/downloads/DownloadFileManager.ts'

test('lists uploaded captions, plus machine captions in the spoken language and English only', () => {
  const tracks = siteCaptions({
    subtitles: { si: [{ name: 'Sinhala' }], live_chat: [{}] },
    automatic_captions: { 'ja-orig': [{}], ja: [{}], en: [{}], fr: [{}], de: [{}] }
  })
  assert.deepEqual(tracks.map((track) => track.lang), ['si', 'ja-orig', 'en'])
})

test('the caption choice travels with the download without disturbing the Referer', () => {
  const stored = withCaptions(withReferer('https://v.example/a.mp4', 'https://site.example/p'), [
    { kind: 'site', lang: 'en', label: 'English' }
  ])
  assert.deepEqual(splitReferer(stored), { url: 'https://v.example/a.mp4', referer: 'https://site.example/p' })
  assert.equal(readCaptions(stored)[0]?.lang, 'en')
  assert.deepEqual(readCaptions('https://v.example/a.mp4'), [])
})

test('page caption files skip seek-bar previews and captions of another video', () => {
  assert.ok(!isCaptionFileUrl('https://cdn.example/thumbnails.vtt'))
  const caption = (url: string, mediaUrl: string | null = null) => ({ url, lang: null, label: null, mediaUrl })
  const tracks = mergeCaptions(
    [],
    [caption('https://cdn.example/movie.si.vtt'), caption('https://cdn.example/other.en.vtt', 'https://cdn.example/other.mp4')],
    'https://cdn.example/movie.mp4',
    null
  )
  assert.deepEqual(tracks.map((track) => [track.lang, track.label]), [['si', 'Sinhala']])
})

async function run(status: number) {
  const directory = await mkdtemp(join(tmpdir(), 'velo-cap-'))
  const fileManager = new DownloadFileManager(directory)
  const video = join(await fileManager.getDirectory(), 'Movie.mp4')
  await writeFile(video, 'video')
  await writeFile(join(directory, 'Movie.srt'), 'mine')
  const executor = createCaptionExecutor(async () => ({ filePath: video, receivedBytes: 5, totalBytes: 5 }), {
    fileManager,
    resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }),
    cacheDir: directory,
    fetch: (async () => new Response('1\n00:00:01,000 --> 00:00:02,000\nHi\n', { status })) as typeof fetch
  })
  const sourceUrl = withCaptions('https://v.example/a.mp4', [
    { kind: 'file', lang: 'en', label: 'English', url: 'https://v.example/a.srt', referer: null }
  ])
  const result = await executor(
    { sourceUrl, container: 'mp4', resolution: null } as never,
    { signal: new AbortController().signal, reportProgress: async () => {}, flushProgress: async () => {} }
  )
  const read = (name: string) => readFile(join(directory, name), 'utf8').catch(() => null)
  const files = { original: await read('Movie.srt'), added: await read('Movie (1).srt') }
  await rm(directory, { recursive: true, force: true })
  return { result, files }
}

test('saves the caption beside the video and never replaces an existing file', async () => {
  const { result, files } = await run(200)
  assert.equal(result.warning, null)
  assert.equal(files.original, 'mine')
  assert.match(files.added ?? '', /Hi/)
})

test('a caption failure leaves the video completed, with a warning', async () => {
  const { result } = await run(404)
  assert.equal(result.published, true)
  assert.match(result.warning ?? '', /could not be downloaded/)
})

test('captions only: the download is the .srt file and no video is fetched', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velo-cap-'))
  const fileManager = new DownloadFileManager(directory)
  let videoRuns = 0
  const executor = createCaptionExecutor(async () => { videoRuns += 1; throw new Error('no video expected') }, {
    fileManager,
    resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }),
    cacheDir: directory,
    fetch: (async () => new Response('1\n00:00:01,000 --> 00:00:02,000\nHi\n')) as typeof fetch
  })
  const sourceUrl = withCaptions('https://v.example/a.mp4', [
    { kind: 'file', lang: 'si', label: 'Sinhala', url: 'https://v.example/a.si.srt', referer: null }
  ])
  const result = await executor(
    { sourceUrl, container: 'srt', resolution: null, fileName: 'Movie.si.srt', filePath: null, partialPath: null } as never,
    { signal: new AbortController().signal, reportProgress: async () => {}, flushProgress: async () => {} }
  )
  assert.equal(videoRuns, 0)
  assert.match(result.filePath, /Movie\.si\.srt$/)
  assert.match(await readFile(result.filePath, 'utf8'), /Hi/)
  await rm(directory, { recursive: true, force: true })
})

function siteRecord(container: string) {
  return {
    sourceUrl: withCaptions('https://www.youtube.com/watch?v=abcdefghijk', [{ kind: 'site', lang: 'en', label: 'English' }]),
    container,
    resolution: null
  }
}

function fakeContext() {
  return { signal: new AbortController().signal, reportProgress: async () => {}, flushProgress: async () => {} }
}

test('an audio download gets its captions as an .srt file beside it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velo-cap-'))
  const fileManager = new DownloadFileManager(directory)
  const audio = join(await fileManager.getDirectory(), 'Song.m4a')
  await writeFile(audio, 'audio')
  const executor = createCaptionExecutor(async () => ({ filePath: audio, receivedBytes: 5, totalBytes: 5 }), {
    fileManager,
    resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }),
    cacheDir: directory,
    fetch: (async () => new Response('1\n00:00:01,000 --> 00:00:02,000\nHi\n')) as typeof fetch
  })
  const sourceUrl = withCaptions('https://v.example/a.m4a', [
    { kind: 'file', lang: 'en', label: 'English', url: 'https://v.example/a.srt', referer: null }
  ])
  const result = await executor({ sourceUrl, container: 'm4a', resolution: null } as never, fakeContext())
  assert.equal(result.warning, null)
  assert.match(await readFile(join(await fileManager.getDirectory(), 'Song.srt'), 'utf8'), /Hi/)
  await rm(directory, { recursive: true, force: true })
})

test('caption requests go one at a time, and a 429 is retried after a longer pause', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velo-cap-'))
  const fileManager = new DownloadFileManager(directory)
  const first = join(await fileManager.getDirectory(), 'First.m4a')
  const second = join(await fileManager.getDirectory(), 'Second.m4a')
  await writeFile(first, 'audio')
  await writeFile(second, 'audio')
  let active = 0
  let maxActive = 0
  let calls = 0
  const sleeps: number[] = []
  const executor = createCaptionExecutor(async (record: { fileName: string }) => ({ filePath: record.fileName === 'a' ? first : second, receivedBytes: 5, totalBytes: 5 }), {
    fileManager,
    resolve: () => ({ ytDlpPath: 'yt-dlp', ffmpegPath: null, jsRuntime: null }),
    cacheDir: directory,
    sleep: async (ms: number) => { sleeps.push(ms) },
    run: (async (options: { args: string[] }) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      calls += 1
      const call = calls
      await new Promise((resolve) => setTimeout(resolve, 15))
      active -= 1
      // The first run is refused with HTTP 429; later runs succeed.
      if (call === 1) {
        return { exitCode: 0, signalCode: null, aborted: false, stdout: '', stderrTail: "ERROR: Unable to download video subtitles for 'en': HTTP Error 429: Too Many Requests" }
      }
      const dir = options.args[options.args.indexOf('-P') + 1] as string
      await writeFile(join(dir, 'media.en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHi\n')
      return { exitCode: 0, signalCode: null, aborted: false, stdout: '', stderrTail: '' }
    }) as never
  })
  const [one, two] = await Promise.all([
    executor({ ...siteRecord('m4a'), fileName: 'a' } as never, fakeContext()),
    executor({ ...siteRecord('m4a'), fileName: 'b' } as never, fakeContext())
  ])
  assert.equal(maxActive, 1)
  assert.ok(calls >= 3, `expected a retry, saw ${calls} runs`)
  assert.ok(sleeps.some((ms) => ms >= 15_000), 'a long pause follows the 429')
  assert.equal(one.warning, null)
  assert.equal(two.warning, null)
  await rm(directory, { recursive: true, force: true })
})

function stuckSiteExecutor(directory: string, fileManager: unknown, video: string, extra: Record<string, unknown> = {}) {
  return createCaptionExecutor(async () => ({ filePath: video, receivedBytes: 5, totalBytes: 5 }), {
    fileManager,
    resolve: () => ({ ytDlpPath: 'yt-dlp', ffmpegPath: null, jsRuntime: null }),
    cacheDir: directory,
    // Every run is refused with HTTP 429, so the caption line keeps cooling down.
    run: (async () => ({ exitCode: 0, signalCode: null, aborted: false, stdout: '', stderrTail: 'HTTP Error 429: Too Many Requests' })) as never,
    ...extra
  } as never)
}

test('a download stuck behind rate-limited captions finishes with a warning instead of staying on "Merging"', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velo-cap-'))
  const fileManager = new DownloadFileManager(directory)
  const video = join(await fileManager.getDirectory(), 'Stuck.mp4')
  await writeFile(video, 'video')
  // Real timers and a tiny budget: the cool-down after the 429 is 20 s, far longer than the budget.
  const executor = stuckSiteExecutor(directory, fileManager, video, { stageBudgetMs: 150 })
  const started = Date.now()
  const result = await executor(siteRecord('mp4') as never, fakeContext())
  const took = Date.now() - started
  assert.ok(took < 3000, `expected to give up within the budget, took ${took} ms`)
  assert.equal(result.published, true)
  assert.match(result.warning ?? '', /^The video was saved, but 1 of 1 captions could not be downloaded/)
  assert.equal(await readFile(video, 'utf8'), 'video')
  await rm(directory, { recursive: true, force: true })
})

test('pausing or closing the app while captions wait in line ends the wait at once and keeps the file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velo-cap-'))
  const fileManager = new DownloadFileManager(directory)
  const video = join(await fileManager.getDirectory(), 'Waiting.mp4')
  await writeFile(video, 'video')
  const executor = stuckSiteExecutor(directory, fileManager, video)
  const controller = new AbortController()
  const context = { signal: controller.signal, reportProgress: async () => {}, flushProgress: async () => {} }
  // The first download hits a 429 and starts the long cool-down; the second then waits behind it.
  const first = await stuckSiteExecutor(directory, fileManager, video, { stageBudgetMs: 100 })(siteRecord('mp4') as never, fakeContext())
  assert.equal(first.published, true)
  const started = Date.now()
  const pending = executor(siteRecord('mp4') as never, context)
  setTimeout(() => controller.abort('shutdown'), 80)
  const result = await pending
  assert.ok(Date.now() - started < 2000, 'the wait ended when the download was stopped')
  assert.equal(result.published, true)
  assert.doesNotMatch(result.warning ?? '', /captions could not be added/)
  assert.match(result.warning ?? '', /stopped/)
  await rm(directory, { recursive: true, force: true })
})

test('an audio file is called an audio file in the caption warning', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velo-cap-'))
  const fileManager = new DownloadFileManager(directory)
  const audio = join(await fileManager.getDirectory(), 'Song.m4a')
  await writeFile(audio, 'audio')
  const executor = createCaptionExecutor(async () => ({ filePath: audio, receivedBytes: 5, totalBytes: 5 }), {
    fileManager,
    resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }),
    cacheDir: directory,
    fetch: (async () => new Response('nope', { status: 404 })) as typeof fetch
  })
  const sourceUrl = withCaptions('https://v.example/a.m4a', [{ kind: 'file', lang: 'en', label: 'English', url: 'https://v.example/a.srt', referer: null }])
  const result = await executor({ sourceUrl, container: 'm4a', resolution: null } as never, fakeContext())
  assert.match(result.warning ?? '', /^The audio file was saved, but 1 of 1 captions/)
  await rm(directory, { recursive: true, force: true })
})

test('running the same download again does not pile up identical caption copies', async () => {
  const { result, files } = await run(200)
  assert.equal(result.warning, null)
  assert.equal(files.original, 'mine')
  assert.match(files.added ?? '', /Hi/)
})
