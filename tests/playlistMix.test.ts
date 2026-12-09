import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { playlistCandidateFor } from '../src/main/extractor/embeddedPlayers.ts'
// @ts-ignore
import { buildProbeArguments, buildThumbnailArguments, PLAYLIST_READ_LIMIT } from '../src/main/extractor/ytdlp.ts'

const base = { cacheDir: '/c', jsRuntime: null, ffmpegPath: null }

test('a video opened from a YouTube Mix also offers the whole Mix', () => {
  const found = playlistCandidateFor('https://www.youtube.com/watch?v=xvT1jH8B9AM&list=RDMMxvT1jH8B9AM&start_radio=1')
  assert.deepEqual(found, {
    url: 'https://www.youtube.com/watch?v=xvT1jH8B9AM&list=RDMMxvT1jH8B9AM',
    referer: null,
    origin: 'page',
    playlist: true
  })
})

test('YouTube Music and ordinary playlists are recognised too', () => {
  assert.ok(playlistCandidateFor('https://music.youtube.com/watch?v=xvT1jH8B9AM&list=PLabcdefghijklmnop'))
  assert.ok(playlistCandidateFor('https://m.youtube.com/watch?v=xvT1jH8B9AM&list=PLabcdefghijklmnop&index=3'))
})

test('no playlist is offered for a lone video, a login-only list, or another site', () => {
  assert.equal(playlistCandidateFor('https://www.youtube.com/watch?v=xvT1jH8B9AM'), null)
  assert.equal(playlistCandidateFor('https://www.youtube.com/watch?v=xvT1jH8B9AM&list=WL'), null)
  assert.equal(playlistCandidateFor('https://www.youtube.com/playlist?list=PLabcdefghijklmnop'), null)
  assert.equal(playlistCandidateFor('https://example.com/watch?v=xvT1jH8B9AM&list=PLabcdefghijklmnop'), null)
})

test('probing a playlist drops --no-playlist and caps how much of a Mix is read', () => {
  const single = buildProbeArguments({ ...base, url: 'https://www.youtube.com/watch?v=a' })
  assert.ok(single.includes('--no-playlist') && !single.includes('--yes-playlist'))
  const list = buildProbeArguments({ ...base, url: 'https://www.youtube.com/watch?v=a&list=RDx', playlist: true })
  assert.ok(list.includes('--yes-playlist') && !list.includes('--no-playlist'))
  assert.equal(list[list.indexOf('--playlist-end') + 1], String(PLAYLIST_READ_LIMIT))
  assert.equal(list.at(-2), '--')
})

test('the fallback picture lookup never downloads the video', () => {
  const args = buildThumbnailArguments({ ...base, url: 'https://www.youtube.com/watch?v=a&list=RDx', workDir: '/w' })
  assert.ok(args.includes('--skip-download') && args.includes('--write-thumbnail') && args.includes('--no-playlist'))
})

// @ts-ignore
import { ExtractorService } from '../src/main/extractor/ExtractorService.ts'

function mixService(): ExtractorService {
  let id = 0
  return new ExtractorService({
    resolve: () => ({ ytDlpPath: '/fake/yt-dlp', ffmpegPath: '/fake/ffmpeg', jsRuntime: null }),
    cacheDir: '/tmp/cache',
    createId: () => `id-${++id}`,
    fetch: (async () => new Response('x', { status: 404 })) as typeof fetch,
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
}

test('a playlist lists its tracks so each can be picked', async () => {
  const [view] = await mixService().probeAll([{ url: 'https://www.youtube.com/watch?v=a&list=RDx', referer: null, origin: 'page', playlist: true }], { mode: 'audio' })
  assert.deepEqual(view!.entries.map((entry: { id: string; title: string }) => [entry.id, entry.title]), [['e-0', 'Song a'], ['e-1', 'Song b'], ['e-2', 'Song c']])
})

test('the whole playlist, or only the ticked tracks, can be queued', async () => {
  const request = { url: 'https://www.youtube.com/watch?v=a&list=RDx', referer: null, origin: 'page' as const, playlist: true }
  const all = mixService()
  const [wholeView] = await all.probeAll([request], { mode: 'audio' })
  assert.equal(all.createRecords(wholeView!.probeId, 'a-m4a').length, 3)

  const some = mixService()
  const [view] = await some.probeAll([request], { mode: 'audio' })
  const records = some.createRecords(view!.probeId, 'a-m4a', [], ['e-0', 'e-2'])
  assert.deepEqual(records.map((record: { fileName: string }) => record.fileName), ['Song a.m4a', 'Song c.m4a'])

  const none = mixService()
  const [empty] = await none.probeAll([request], { mode: 'audio' })
  assert.throws(() => none.createRecords(empty!.probeId, 'a-m4a', [], []), /at least one/)
})

test('a playlist can be saved at a chosen quality, which each item carries', async () => {
  const extractor = mixService()
  const [view] = await extractor.probeAll([{ url: 'https://www.youtube.com/watch?v=a&list=RDx', referer: null, origin: 'page', playlist: true }])
  assert.ok(view!.options.some((option: { id: string }) => option.id === 'v-720'))
  const records = extractor.createRecords(view!.probeId, 'v-720')
  assert.deepEqual(records.map((record: { resolution: string | null }) => record.resolution), ['720p', '720p', '720p'])
})

test('playlist thumbnails: one picture per ticked track, by size rank', async () => {
  const extractor = mixService()
  const [view] = await extractor.probeAll([{ url: 'https://www.youtube.com/watch?v=a&list=RDx', referer: null, origin: 'page', playlist: true }])
  assert.deepEqual(view!.thumbnails.map((choice: { id: string }) => choice.id), ['t-0', 't-1', 't-2'])
  const records = extractor.createRecords(view!.probeId, 't-0', [], ['e-1'])
  assert.equal(records.length, 1)
  assert.equal(records[0]!.container, 'jpg')
  assert.match(records[0]!.fileName, /^Song b \(1280x720\)\.jpg$/)
  // The check is kept, so the same playlist can still be downloaded afterwards.
  assert.equal(extractor.createRecords(view!.probeId, 'a-m4a').length, 3)
})

test('several downloads are grouped under the playlist name; a lone one is not', async () => {
  const request = { url: 'https://www.youtube.com/watch?v=a&list=RDx', referer: null, origin: 'page' as const, playlist: true }
  const queue = async (captions: string[], entries: string[]) => {
    const service = mixService()
    const [view] = await service.probeAll([request], { mode: 'audio' })
    return service.createRecords(view!.probeId, 'a-m4a', captions, entries).map((record: { folder?: string }) => record.folder)
  }
  assert.deepEqual(await queue([], ['e-0', 'e-1']), ['My Mix', 'My Mix'])
  assert.deepEqual(await queue([], ['e-0']), [undefined])
  assert.deepEqual(await queue(['c-0'], ['e-0']), ['My Mix'])
})
