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
