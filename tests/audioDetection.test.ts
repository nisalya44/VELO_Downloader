import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { audioMediaCandidates } from '../src/main/extractor/embeddedPlayers.ts'
// @ts-ignore
import { ExtractorService } from '../src/main/extractor/ExtractorService.ts'
// @ts-ignore
import { engineOrder } from '../src/main/downloads/createUniversalExecutor.ts'
// @ts-ignore
import { buildFfmpegArguments } from '../src/main/downloads/FfmpegDownloadExecutor.ts'
// @ts-ignore
import { useUiStore } from '../src/renderer/src/stores/uiStore.ts'

const PAGE = 'https://site.example/album'

function service(): ExtractorService {
  let id = 0
  return new ExtractorService({
    resolve: () => ({ ytDlpPath: '/fake/yt-dlp', ffmpegPath: '/fake/ffmpeg', jsRuntime: null }),
    cacheDir: '/tmp/cache',
    createId: () => `id-${++id}`,
    fetch: (async () =>
      new Response('x', { status: 206, headers: { 'content-type': 'audio/mpeg', 'content-range': 'bytes 0-0/2048' } })) as typeof fetch,
    runJson: async () => JSON.stringify({
      id: 'v1', title: 'A clip', duration: 60,
      formats: [{ vcodec: 'h264', acodec: 'aac', height: 720 }]
    })
  })
}

const file = (name: string, kind = 'audio') => ({
  url: `https://cdn.example/${name}`, source: 'network', container: null, durationSeconds: null, kind
})

test('audio scan keeps more than three files and puts audio first', () => {
  const found = audioMediaCandidates(
    [file('movie.mp4', 'video'), file('1.mp3'), file('2.mp3'), file('3.mp3'), file('4.mp3')],
    PAGE
  )
  assert.equal(found.length, 5)
  assert.ok(found[0]?.url.endsWith('1.mp3'))
  assert.ok(found[4]?.url.endsWith('movie.mp4'))
})

test('every audio file is listed under its own name', async () => {
  const candidates = audioMediaCandidates([file('a/track.mp3'), file('b/track.mp3'), file('two.mp3')], PAGE)
  const found = await service().probeAll(candidates, { mode: 'audio', titleHint: 'Album page' })
  assert.deepEqual(found.map((view) => view.title).sort(), ['track', 'track', 'two'])
})

test('videos are offered as sound only', async () => {
  const extractor = service()
  const found = await extractor.probeAll([{ url: PAGE, referer: null, origin: 'page' }], { mode: 'audio' })
  assert.deepEqual(found[0]?.options.map((option) => option.id), ['a-m4a', 'a-mp3'])
  assert.throws(() => extractor.createRecords(found[0]!.probeId, 'v-best'))
  assert.equal(extractor.createRecords(found[0]!.probeId, 'a-mp3')[0]?.container, 'mp3')
})

test('a video file is converted, an audio file can be kept as it is', async () => {
  const extractor = service()
  const found = await extractor.probeAll(
    audioMediaCandidates([file('song.ogg'), file('movie.mp4', 'video')], PAGE),
    { mode: 'audio' }
  )
  const song = found.find((view) => view.title === 'song')!
  const movie = found.find((view) => view.title === 'movie')!
  assert.deepEqual(movie.options.map((option) => option.id), ['a-m4a', 'a-mp3'])
  assert.equal(extractor.createRecords(song.probeId, 'a-direct')[0]?.container, 'ogg')
  const converted = extractor.createRecords(movie.probeId, 'a-m4a')[0]!
  assert.equal(converted.fileName, 'movie.m4a')
  assert.deepEqual(engineOrder(converted), ['yt-dlp', 'ffmpeg'])
})

test('FFmpeg drops the picture for audio jobs', () => {
  const args = buildFfmpegArguments({ url: 'https://cdn.example/v.mp4', referer: null, output: 'media.mp3', audio: 'mp3' })
  assert.ok(args.includes('-vn'))
  assert.ok(!args.includes('copy'))
})

test('the two toolbar buttons switch the drawer, and each closes only its own list', () => {
  useUiStore.setState({ detectionOpen: false, detectionMode: 'video' })
  const state = () => [useUiStore.getState().detectionOpen, useUiStore.getState().detectionMode]
  useUiStore.getState().toggleDetection()
  useUiStore.getState().toggleAudioDetection()
  assert.deepEqual(state(), [true, 'audio'])
  useUiStore.getState().toggleAudioDetection()
  assert.deepEqual(state(), [false, 'audio'])
})
