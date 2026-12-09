import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { ExtractorService } from '../src/main/extractor/ExtractorService.ts'
// @ts-ignore
import { isCoverDisabled, readCover } from '../src/main/extractor/thumbnails.ts'

// A real (tiny) JPEG header is enough: the picture type is read from the bytes.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])

function service(options: { missing?: Set<string>; mislabelled?: boolean } = {}) {
  let id = 0
  const requested: string[] = []
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input)
    requested.push(url)
    if (options.missing?.has(url)) return new Response('no', { status: 404 })
    // Many servers label pictures as octet-stream or leave the type out.
    return new Response(JPEG, { status: 200, headers: options.mislabelled ? { 'content-type': 'application/octet-stream' } : { 'content-type': 'image/jpeg' } })
  }) as typeof fetch
  const instance = new ExtractorService({
    resolve: () => ({ ytDlpPath: '/fake/yt-dlp', ffmpegPath: '/fake/ffmpeg', jsRuntime: null }),
    cacheDir: '/tmp/cache',
    createId: () => `id-${++id}`,
    fetch: fetcher,
    runJson: async () =>
      JSON.stringify({
        _type: 'playlist',
        extractor_key: 'YoutubeTab',
        title: 'My Mix',
        entries: ['a', 'b', 'c'].map((name) => ({
          id: name.repeat(11),
          title: `Song ${name}`,
          url: `https://www.youtube.com/watch?v=${name.repeat(11)}`,
          duration: 200
        }))
      })
  })
  return { instance, requested }
}

const mix = { url: 'https://www.youtube.com/watch?v=a&list=RDx', referer: null, origin: 'page' as const, playlist: true }

test('every track of a Mix gets its own picture on the download card', async () => {
  const { instance } = service()
  const [view] = await instance.probeAll([mix], { mode: 'audio' })
  const made = instance.createRecords(view!.probeId, 'a-m4a')
  assert.ok(made.every((record: { thumbnailUrl: string | null }) => record.thumbnailUrl === null))
  const filled = await instance.fillPreviews(made)
  assert.equal(filled.length, 3)
  for (const record of filled) assert.match(record.thumbnailUrl ?? '', /^data:image\/jpeg;base64,/)
})

test('a picture the server labels wrongly is still accepted, and a missing size falls back to the next', async () => {
  const { instance, requested } = service({
    mislabelled: true,
    missing: new Set(['https://i.ytimg.com/vi/aaaaaaaaaaa/mqdefault.jpg'])
  })
  const [view] = await instance.probeAll([mix], { mode: 'audio' })
  const filled = await instance.fillPreviews(instance.createRecords(view!.probeId, 'a-m4a', [], ['e-0']))
  assert.match(filled[0]!.thumbnailUrl ?? '', /^data:image\/jpeg;base64,/)
  assert.ok(requested.includes('https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg'))
})

test('a track whose pictures all fail keeps no picture instead of failing the download', async () => {
  const { instance } = service({
    missing: new Set(['mqdefault', 'hqdefault'].flatMap((size) => ['a', 'b', 'c'].map((n) => `https://i.ytimg.com/vi/${n.repeat(11)}/${size}.jpg`)))
  })
  const [view] = await instance.probeAll([mix], { mode: 'audio' })
  const filled = await instance.fillPreviews(instance.createRecords(view!.probeId, 'a-m4a'))
  assert.equal(filled.length, 3)
  assert.ok(filled.every((record: { thumbnailUrl: string | null }) => record.thumbnailUrl === null))
})

test('merging the thumbnail can be switched off, and stays on by default', async () => {
  const on = service()
  const [onView] = await on.instance.probeAll([mix], { mode: 'audio' })
  const defaults = on.instance.createRecords(onView!.probeId, 'a-m4a')
  assert.ok(defaults.every((record: { sourceUrl: string }) => !isCoverDisabled(record.sourceUrl)))

  const off = service()
  const [offView] = await off.instance.probeAll([mix], { mode: 'audio' })
  const plain = off.instance.createRecords(offView!.probeId, 'a-m4a', [], undefined, false)
  assert.equal(plain.length, 3)
  for (const record of plain) {
    assert.equal(isCoverDisabled(record.sourceUrl), true)
    assert.equal(readCover(record.sourceUrl), null)
  }
})
