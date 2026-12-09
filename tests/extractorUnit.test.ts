import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DownloadManager, type DownloadExecutor } from '../src/main/downloads/DownloadManager.ts'
import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadRepository } from '../src/main/downloads/DownloadRepository.ts'
import { usesDirectHttp } from '../src/main/downloads/createUniversalExecutor.ts'
import {
  describeJsRuntime,
  extractorEnvironment,
  jsRuntimeArguments,
  resolveExtractor
} from '../src/main/extractor/binaries.ts'
import {
  availableHeights,
  buildPlaylistOptions,
  buildVideoOptions,
  estimateVideoBytes,
  normalizeProbe,
  type VideoProbe
} from '../src/main/extractor/extractorInfo.ts'
import { parseNetworkMediaRequest, parseNetworkMediaResponse } from '../src/main/media/NetworkMediaDetector.ts'
import { detectedMediaCandidates, embeddedPlayerCandidates, refererFor } from '../src/main/extractor/embeddedPlayers.ts'
import { ExtractorService, normalizeExtractableUrl } from '../src/main/extractor/ExtractorService.ts'
import {
  buildDownloadArguments,
  buildProbeArguments,
  formatSelector,
  friendlyYtDlpError,
  isFinalizingPostprocessor,
  LineSplitter,
  parseProgressLine,
  planFromRecord,
  ProgressAggregator,
  splitReferer,
  withReferer
} from '../src/main/extractor/ytdlp.ts'

// ------------------------------------------------------------------ planning

test('planFromRecord reads audio containers and height caps from stored fields', () => {
  assert.deepEqual(planFromRecord({ container: 'mp3', resolution: null }), { mode: 'audio', extension: 'mp3', maxHeight: null })
  assert.deepEqual(planFromRecord({ container: 'm4a', resolution: '720p' }), { mode: 'audio', extension: 'm4a', maxHeight: null })
  assert.deepEqual(planFromRecord({ container: 'mp4', resolution: '1080p' }), { mode: 'video', extension: 'mp4', maxHeight: 1080 })
  assert.deepEqual(planFromRecord({ container: 'mp4', resolution: null }), { mode: 'video', extension: 'mp4', maxHeight: null })
  assert.equal(planFromRecord({ container: 'mp4', resolution: 'best' }).maxHeight, null)
})

test('format selectors cap height but still fall back to a playable format', () => {
  assert.equal(formatSelector({ mode: 'video', extension: 'mp4', maxHeight: null }), 'bv*+ba/b')
  assert.equal(
    formatSelector({ mode: 'video', extension: 'mp4', maxHeight: 720 }),
    'bv*[height<=?720]+ba/b[height<=?720]/bv*+ba/b'
  )
  assert.equal(formatSelector({ mode: 'audio', extension: 'm4a', maxHeight: null }), 'ba[ext=m4a]/ba/b')
})

test('download arguments are safe: URL after "--", no DRM bypass, no cookies, no shell string', () => {
  const url = 'https://www.youtube.com/watch?v=abc&list=xyz'
  const args = buildDownloadArguments({
    plan: { mode: 'video', extension: 'mp4', maxHeight: 1080 },
    url,
    workDir: 'C:\\data\\job.work',
    cacheDir: 'C:\\data\\cache',
    ffmpegPath: 'C:\\bin\\ffmpeg.exe',
    jsRuntime: { kind: 'deno', path: 'C:\\bin\\deno.exe' }
  })

  assert.equal(args.at(-2), '--')
  assert.equal(args.at(-1), url)
  assert.ok(args.includes('--ignore-config'))
  assert.ok(args.includes('--no-playlist'))
  assert.deepEqual(args.slice(args.indexOf('-P'), args.indexOf('-P') + 2), ['-P', 'C:\\data\\job.work'])
  assert.deepEqual(args.slice(args.indexOf('--js-runtimes'), args.indexOf('--js-runtimes') + 2), ['--js-runtimes', 'deno:C:\\bin\\deno.exe'])
  assert.deepEqual(args.slice(args.indexOf('--ffmpeg-location'), args.indexOf('--ffmpeg-location') + 2), ['--ffmpeg-location', 'C:\\bin\\ffmpeg.exe'])
  assert.ok(args.includes('--merge-output-format'))

  for (const forbidden of ['--allow-unplayable-formats', '--cookies', '--cookies-from-browser', '--username', '--password', '--no-check-certificates']) {
    assert.ok(!args.includes(forbidden), `${forbidden} must never be used`)
  }
})

test('audio plans extract audio and probe arguments only read metadata', () => {
  const audio = buildDownloadArguments({
    plan: { mode: 'audio', extension: 'mp3', maxHeight: null },
    url: 'https://example.test/a',
    workDir: '/tmp/w',
    cacheDir: '/tmp/c',
    ffmpegPath: null,
    jsRuntime: null
  })
  assert.ok(audio.includes('-x'))
  assert.deepEqual(audio.slice(audio.indexOf('--audio-format'), audio.indexOf('--audio-format') + 2), ['--audio-format', 'mp3'])
  assert.ok(!audio.includes('--ffmpeg-location'))
  assert.ok(!audio.includes('--js-runtimes'))

  const probe = buildProbeArguments({ url: 'https://example.test/a', cacheDir: '/tmp/c', ffmpegPath: null, jsRuntime: null })
  assert.ok(probe.includes('--skip-download'))
  assert.ok(probe.includes('-J'))
  assert.equal(probe.at(-2), '--')
})

// ------------------------------------------------------------------ progress

test('parseProgressLine reads download and post-processing records', () => {
  const event = parseProgressLine('VELO_DL|downloading|1048576|5242880|NA|262144.5|16|media.f137.mp4')
  assert.deepEqual(event, {
    kind: 'download',
    status: 'downloading',
    downloadedBytes: 1048576,
    totalBytes: 5242880,
    totalBytesEstimate: null,
    speed: 262144.5,
    eta: 16,
    filename: 'media.f137.mp4'
  })
  assert.deepEqual(parseProgressLine('VELO_PP|started|Merger'), { kind: 'postprocess', status: 'started', postprocessor: 'Merger' })
  assert.equal(parseProgressLine('[download] 10% of 5MiB'), null)
  assert.equal(parseProgressLine('VELO_DL|too|short'), null)
  assert.ok(isFinalizingPostprocessor('FFmpegMerger'))
  assert.ok(isFinalizingPostprocessor('ExtractAudio'))
  assert.ok(!isFinalizingPostprocessor('MoveFiles'))
})

test('ProgressAggregator combines separate video and audio files', () => {
  const aggregator = new ProgressAggregator(10_000)
  let snap = aggregator.update({
    kind: 'download', status: 'downloading', downloadedBytes: 4000, totalBytes: 8000,
    totalBytesEstimate: null, speed: 1000, eta: 4, filename: 'media.f1.mp4'
  })
  assert.equal(snap.receivedBytes, 4000)
  assert.equal(snap.totalBytes, 10_000)
  assert.equal(snap.etaSeconds, 6)

  snap = aggregator.update({
    kind: 'download', status: 'finished', downloadedBytes: 8000, totalBytes: 8000,
    totalBytesEstimate: null, speed: null, eta: null, filename: 'media.f1.mp4'
  })
  snap = aggregator.update({
    kind: 'download', status: 'downloading', downloadedBytes: 1000, totalBytes: 2000,
    totalBytesEstimate: null, speed: 500, eta: 2, filename: 'media.f2.m4a'
  })
  assert.equal(snap.receivedBytes, 9000)
  assert.equal(snap.totalBytes, 10_000)

  // The estimate was too low: the total grows instead of going below what is downloaded.
  const small = new ProgressAggregator(100)
  const grown = small.update({
    kind: 'download', status: 'downloading', downloadedBytes: 900, totalBytes: null,
    totalBytesEstimate: null, speed: null, eta: null, filename: 'x'
  })
  assert.equal(grown.totalBytes, 900)
  assert.equal(new ProgressAggregator(null).snapshot().totalBytes, null)
})

test('progress never moves backwards when a resumed file reports a smaller figure', () => {
  const aggregator = new ProgressAggregator(null)
  const base = { kind: 'download' as const, status: 'downloading', totalBytes: null, totalBytesEstimate: null, speed: null, eta: null, filename: 'f' }
  assert.equal(aggregator.update({ ...base, downloadedBytes: 5000 }).receivedBytes, 5000)
  assert.equal(aggregator.update({ ...base, downloadedBytes: 100, filename: 'g' }).receivedBytes, 5100)
})

test('LineSplitter keeps text that spans chunks', () => {
  const splitter = new LineSplitter()
  assert.deepEqual(splitter.push('one\ntw'), ['one'])
  assert.deepEqual(splitter.push('o\r\nthree'), ['two'])
  assert.deepEqual(splitter.flush(), ['three'])
  assert.deepEqual(splitter.flush(), [])
})

// -------------------------------------------------------------------- errors

test('friendlyYtDlpError turns common failures into actions', () => {
  assert.match(friendlyYtDlpError('ERROR: Postprocessing: ffprobe and ffmpeg not found'), /FFmpeg/)
  assert.match(friendlyYtDlpError("ERROR: [youtube] abc: Sign in to confirm you're not a bot"), /not a bot/)
  assert.match(friendlyYtDlpError('ERROR: [youtube] abc: Private video. Sign in if you have been granted access'), /login or membership/)
  assert.match(friendlyYtDlpError('ERROR: Unsupported URL: https://example.test/x'), /No downloadable video/)
  assert.match(friendlyYtDlpError('ERROR: This video is DRM protected'), /DRM/)
  assert.match(friendlyYtDlpError('HTTP Error 429: Too Many Requests'), /rate-limiting/)
  assert.match(friendlyYtDlpError('WARNING: No supported JavaScript runtime could be found'), /JavaScript runtime/)
  assert.equal(friendlyYtDlpError('ERROR: [generic] Something odd happened'), 'Something odd happened')
  assert.equal(friendlyYtDlpError(''), 'The extraction engine stopped without an error message.')
})

// ------------------------------------------------------------------ binaries

test('resolveExtractor prefers env, then the bundled folder, then PATH', () => {
  const present = new Set([
    '/app/bin/yt-dlp', '/app/bin/ffmpeg', '/usr/bin/node', '/opt/electron', '/custom/yt-dlp'
  ])
  // path.join uses "\\" on a Windows host, so compare with the separators normalised.
  const slashes = (path: string | null | undefined): string | null => (path ?? null)?.replaceAll('\\', '/') ?? null
  const base = { platform: 'linux' as const, isFile: (path: string) => present.has(slashes(path) ?? '') }

  const bundled = resolveExtractor({ ...base, binDir: '/app/bin', env: { PATH: '/usr/bin' }, electronExecPath: '/opt/electron' })
  assert.equal(slashes(bundled.ytDlpPath), '/app/bin/yt-dlp')
  assert.equal(slashes(bundled.ffmpegPath), '/app/bin/ffmpeg')
  assert.deepEqual(bundled.jsRuntime && { ...bundled.jsRuntime, path: slashes(bundled.jsRuntime.path) }, { kind: 'node', path: '/usr/bin/node' })

  const overridden = resolveExtractor({ ...base, binDir: '/app/bin', env: { PATH: '/usr/bin', VELO_YTDLP_PATH: '/custom/yt-dlp' } })
  assert.equal(overridden.ytDlpPath, '/custom/yt-dlp')

  const electronOnly = resolveExtractor({ ...base, binDir: '/app/bin', env: { PATH: '' }, electronExecPath: '/opt/electron' })
  assert.deepEqual(electronOnly.jsRuntime, { kind: 'electron-node', path: '/opt/electron' })

  const withDeno = resolveExtractor({
    platform: 'win32',
    binDir: 'C:\\app\\bin',
    env: { PATH: '' },
    // path.join on a Linux host uses "/", so compare with separators normalised.
    isFile: (path) => ['C:\\app\\bin\\deno.exe', 'C:\\app\\bin\\yt-dlp.exe'].includes(path.replaceAll('/', '\\'))
  })
  assert.equal(withDeno.jsRuntime?.kind, 'deno')
  assert.equal(withDeno.jsRuntime?.path.replaceAll('/', '\\'), 'C:\\app\\bin\\deno.exe')
  assert.equal(withDeno.ytDlpPath?.replaceAll('/', '\\'), 'C:\\app\\bin\\yt-dlp.exe')
  assert.equal(withDeno.ffmpegPath, null)

  const nothing = resolveExtractor({ ...base, binDir: null, env: { PATH: '' } })
  assert.deepEqual(nothing, { ytDlpPath: null, ffmpegPath: null, jsRuntime: null })
})

test('runtime arguments and environment match the chosen runtime', () => {
  assert.deepEqual(jsRuntimeArguments(null), [])
  assert.deepEqual(jsRuntimeArguments({ kind: 'deno', path: '/d' }), ['--js-runtimes', 'deno:/d'])
  assert.deepEqual(jsRuntimeArguments({ kind: 'electron-node', path: '/e' }), ['--js-runtimes', 'node:/e'])
  assert.equal(extractorEnvironment({ kind: 'electron-node', path: '/e' }, {}).ELECTRON_RUN_AS_NODE, '1')
  assert.equal(extractorEnvironment({ kind: 'deno', path: '/d' }, {}).ELECTRON_RUN_AS_NODE, undefined)
  assert.equal(extractorEnvironment(null, {}).PYTHONIOENCODING, 'utf-8')
  assert.equal(describeJsRuntime({ kind: 'electron-node', path: '/e' }), 'VELO built-in Node.js')
  assert.equal(describeJsRuntime(null), null)
})

// ---------------------------------------------------------------- probe data

const youtubeLike = {
  id: 'abc123',
  title: 'A test video',
  webpage_url: 'https://www.youtube.com/watch?v=abc123',
  extractor_key: 'Youtube',
  uploader: 'Someone',
  duration: 120,
  thumbnails: [
    { url: 'https://img.test/small.jpg', width: 120 },
    { url: 'https://img.test/medium.jpg', width: 480 },
    { url: 'javascript:alert(1)', width: 480 }
  ],
  formats: [
    { vcodec: 'none', acodec: 'mp4a', filesize: 2_000_000 },
    { vcodec: 'avc1', acodec: 'none', height: 1080, filesize: 50_000_000 },
    { vcodec: 'avc1', acodec: 'none', height: 720, filesize: 20_000_000 },
    { vcodec: 'vp9', acodec: 'none', height: 720, filesize_approx: 15_000_000 },
    { vcodec: 'avc1', acodec: 'none', height: 360, filesize: 8_000_000 },
    { vcodec: 'avc1', acodec: 'none', height: 2160, has_drm: true, filesize: 9e9 },
    { ext: 'mhtml', vcodec: 'none', acodec: 'none', height: 90, protocol: 'mhtml' }
  ]
}

test('normalizeProbe keeps real formats, drops DRM and storyboards, and rejects unsafe thumbnails', () => {
  const probe = normalizeProbe(youtubeLike, 'https://youtu.be/abc123')
  assert.equal(probe.kind, 'video')
  if (probe.kind !== 'video') return
  assert.equal(probe.title, 'A test video')
  assert.deepEqual(availableHeights(probe.formats), [1080, 720, 360])
  assert.deepEqual(probe.thumbnailCandidates, ['https://img.test/medium.jpg'])
  assert.equal(estimateVideoBytes(probe.formats, 720), 22_000_000)
  assert.equal(estimateVideoBytes(probe.formats, null), 52_000_000)
})

test('video options list real heights only, plus audio', () => {
  const probe = normalizeProbe(youtubeLike, 'https://youtu.be/abc123') as VideoProbe
  const options = buildVideoOptions(probe)
  assert.deepEqual(options.map((option) => option.id), ['v-best', 'v-720', 'v-360', 'a-m4a', 'a-mp3'])
  assert.equal(options[0]?.label, 'Best available (1080p)')
  assert.equal(options[0]?.height, 1080)
  assert.match(options[1]?.detail ?? '', /about 21\.0 MB|about 20\.\d+ MB|about 21 MB/)
  assert.equal(options.find((option) => option.id === 'a-mp3')?.estimatedBytes, null)
  assert.deepEqual(
    buildPlaylistOptions().map((option) => option.id),
    ['v-best', 'v-2160', 'v-1440', 'v-1080', 'v-720', 'v-480', 'v-360', 'v-240', 'v-144', 'a-m4a', 'a-mp3']
  )
})

test('plain video files without codecs are still offered', () => {
  const probe = normalizeProbe(
    { id: 'x', title: 'x', formats: [{ ext: 'mp4', video_ext: 'mp4', audio_ext: 'none', vcodec: null }] },
    'https://example.test/x.mp4'
  ) as VideoProbe
  assert.equal(buildVideoOptions(probe)[0]?.id, 'v-best')
  assert.equal(buildVideoOptions(probe)[0]?.height, null)
})

test('playlists are flattened and capped; live streams and empty pages are rejected', () => {
  const entries = Array.from({ length: 230 }, (_, index) => ({ id: `v${index}`, thumbnails: [{ url: `https://img.example.test/${index}.jpg`, width: 640, height: 360 }], title: `Video ${index}`, url: `https://example.test/watch?v=${index}` }))
  const playlist = normalizeProbe({ _type: 'playlist', title: 'List', entries: [...entries, { id: 'bad', url: 'ftp://nope' }] }, 'https://example.test/list')
  assert.equal(playlist.kind, 'playlist')
  if (playlist.kind === 'playlist') {
    assert.equal(playlist.entries.length, 200)
    assert.equal(playlist.totalCount, 230)
    assert.equal(playlist.entries[0]?.thumbnails?.[0]?.url, 'https://img.example.test/0.jpg')
  }

  assert.throws(() => normalizeProbe({ _type: 'playlist', entries: [] }, 'https://example.test/l'), /no downloadable videos/)
  assert.throws(() => normalizeProbe({ is_live: true, formats: [{ vcodec: 'avc1', height: 720 }] }, 'https://example.test/l'), /Live streams/)
  assert.throws(() => normalizeProbe({ title: 'x', formats: [] }, 'https://example.test/x'), /No downloadable media/)
  assert.throws(() => normalizeProbe('nope', 'https://example.test/x'), /unreadable/)
})

// ----------------------------------------------------------------- URL rules

test('normalizeExtractableUrl accepts web links and rejects everything else', () => {
  assert.equal(normalizeExtractableUrl(' https://www.youtube.com/watch?v=abc '), 'https://www.youtube.com/watch?v=abc')
  assert.equal(normalizeExtractableUrl('youtu.be/abc'), 'https://youtu.be/abc')
  for (const bad of ['', 'two words', 'file:///C:/secret.mp4', 'javascript:alert(1)', 'ftp://example.test/a.mp4', 'https://user:pw@example.test/a', 'localhostish', 'chrome://settings']) {
    assert.throws(() => normalizeExtractableUrl(bad), undefined, bad)
  }
})

test('usesDirectHttp only claims direct files whose type matches the saved file', () => {
  assert.equal(usesDirectHttp({ sourceUrl: 'https://cdn.test/a/video.mp4', container: 'mp4' }), true)
  assert.equal(usesDirectHttp({ sourceUrl: 'https://cdn.test/a/video.MP4?x=1', container: 'mp4' }), true)
  assert.equal(usesDirectHttp({ sourceUrl: 'https://cdn.test/a/video.webm', container: 'mp4' }), false)
  assert.equal(usesDirectHttp({ sourceUrl: 'https://cdn.test/a/video.mp4', container: 'mp3' }), false)
  assert.equal(usesDirectHttp({ sourceUrl: 'https://www.youtube.com/watch?v=abc', container: 'mp4' }), false)
  assert.equal(usesDirectHttp({ sourceUrl: 'https://cdn.test/live/index.m3u8', container: 'mp4' }), false)
  assert.equal(usesDirectHttp({ sourceUrl: 'https://example.test/v.mp4/stream', container: 'mp4' }), false)
  assert.equal(usesDirectHttp({ sourceUrl: 'not a url', container: 'mp4' }), false)
})

// ------------------------------------------------------------ ExtractorService

function makeService(overrides: { json?: unknown; now?: () => number; fetch?: typeof fetch } = {}): ExtractorService {
  let counter = 0
  return new ExtractorService({
    resolve: () => ({ ytDlpPath: '/fake/yt-dlp', ffmpegPath: '/fake/ffmpeg', jsRuntime: null }),
    cacheDir: '/fake/cache',
    runJson: async () => JSON.stringify(overrides.json ?? youtubeLike),
    fetch: overrides.fetch ?? (async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } })),
    now: overrides.now,
    createId: () => `id-${(counter += 1)}`
  })
}

test('probe returns a URL-free view and createRecords builds queue-ready records', async () => {
  const service = makeService()
  const view = await service.probe('https://www.youtube.com/watch?v=abc123')

  assert.equal(view.title, 'A test video')
  assert.equal(view.thumbnailUrl, 'data:image/jpeg;base64,AQID')
  assert.equal(JSON.stringify(view).includes('youtube.com/watch'), false)

  const [video] = service.createRecords(view.probeId, 'v-720')
  assert.ok(video)
  assert.equal(video.fileName, 'A test video.mp4')
  assert.equal(video.resolution, '720p')
  assert.equal(video.container, 'mp4')
  assert.equal(video.sourceUrl, 'https://www.youtube.com/watch?v=abc123#velo_cover=https%3A%2F%2Fimg.test%2Fsmall.jpg')
  assert.equal(video.status, 'queued')
  assert.equal(video.totalBytes, 22_000_000)
  assert.equal(video.thumbnailUrl, 'data:image/jpeg;base64,AQID')

  // A probe is single-use.
  assert.throws(() => service.createRecords(view.probeId, 'v-720'), /expired/)
})

test('audio and unknown options', async () => {
  const service = makeService()
  const view = await service.probe('https://www.youtube.com/watch?v=abc123')
  assert.throws(() => service.createRecords(view.probeId, 'v-999'), /not available/)
  const [audio] = service.createRecords(view.probeId, 'a-mp3')
  assert.equal(audio?.container, 'mp3')
  assert.equal(audio?.resolution, null)
  assert.equal(audio?.fileName, 'A test video.mp3')
})

test('playlists create one record per entry with unique names and ids', async () => {
  const service = makeService({
    json: {
      _type: 'playlist',
      title: 'Mix',
      entries: [
        { id: 'a', title: 'First/One', url: 'https://example.test/watch?v=a' },
        { id: 'b', title: null, url: 'https://example.test/watch?v=b' }
      ]
    }
  })
  const view = await service.probe('https://example.test/playlist?list=1')
  assert.equal(view.kind, 'playlist')
  assert.equal(view.entryCount, 2)
  const records = service.createRecords(view.probeId, 'v-best')
  assert.equal(records.length, 2)
  assert.equal(new Set(records.map((record) => record.id)).size, 2)
  assert.equal(records[0]?.fileName, 'First_One.mp4')
  assert.match(records[1]?.fileName ?? '', /\.mp4$/)
  assert.ok((records[0]?.createdAt ?? 0) > (records[1]?.createdAt ?? 0), 'earlier items sort first')
})

test('probes expire and thumbnails that are not safe images are ignored', async () => {
  let time = 1_000
  const service = makeService({
    now: () => time,
    fetch: async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })
  })
  const view = await service.probe('https://www.youtube.com/watch?v=abc123')
  assert.equal(view.thumbnailUrl, null)
  time += 16 * 60 * 1000
  assert.throws(() => service.createRecords(view.probeId, 'v-best'), /expired/)
})

test('probe refuses unsupported links before running anything', async () => {
  const service = makeService()
  await assert.rejects(service.probe('file:///etc/passwd'), /http and https/)
  await assert.rejects(service.probe('https://user:pw@example.test/x'), /username or password/)
})

test('probe explains a missing engine', async () => {
  const service = new ExtractorService({
    resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }),
    cacheDir: '/c'
  })
  await assert.rejects(service.probe('https://example.test/a'), /fetch-binaries/)
  const status = await service.getStatus()
  assert.equal(status.available, false)
  assert.match(status.message ?? '', /fetch-binaries/)
})

// ------------------------------------------------- DownloadManager additions

class MemoryRepository implements DownloadRepository {
  readonly rows = new Map<string, DownloadRecord>()
  async list(): Promise<DownloadRecord[]> {
    return [...this.rows.values()].map((record) => ({ ...record }))
  }
  async get(id: string): Promise<DownloadRecord | null> {
    return this.rows.get(id) ?? null
  }
  async upsert(record: DownloadRecord): Promise<void> {
    this.rows.set(record.id, { ...record })
  }
  async remove(id: string): Promise<void> {
    this.rows.delete(id)
  }
  async close(): Promise<void> {}
}

function queuedRecord(): DownloadRecord {
  return {
    id: 'job-1', sourceUrl: 'https://www.youtube.com/watch?v=abc', fileName: 'clip.mp4',
    filePath: null, partialPath: null, thumbnailUrl: null, resolution: '720p', container: 'mp4',
    totalBytes: 1000, receivedBytes: 0, etag: null, lastModified: null, acceptRanges: null,
    status: 'queued', errorMessage: null, createdAt: 1, updatedAt: 1, completedAt: null
  }
}

async function until(read: () => boolean): Promise<void> {
  const started = Date.now()
  while (!read()) {
    if (Date.now() - started > 5000) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

test('executors can enter the merging phase, rename the file, and be cancelled while merging', async () => {
  let release: () => void = () => undefined
  const executor: DownloadExecutor = async (_record, context) => {
    await context.reportProgress({
      receivedBytes: 900,
      totalBytes: 1000,
      filePath: '/files/clip.mp4',
      partialPath: '/files/clip.mp4.part'
    })
    await context.reportProgress({
      receivedBytes: 1000,
      totalBytes: 1000,
      filePath: '/files/clip.mkv',
      partialPath: '/files/clip.mkv.part',
      fileName: 'clip.mkv',
      container: 'mkv',
      phase: 'merging'
    })
    await new Promise<void>((resolve, reject) => {
      release = resolve
      context.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true })
    })
    return { filePath: '/files/clip.mkv' }
  }
  const manager = new DownloadManager(new MemoryRepository(), executor)
  await manager.initialize()
  await manager.add(queuedRecord())

  await until(() => manager.get('job-1')?.status === 'merging')
  const merging = manager.get('job-1')
  assert.equal(merging?.fileName, 'clip.mkv')
  assert.equal(merging?.container, 'mkv')
  assert.equal(merging?.canPause, false)

  await manager.cancel('job-1')
  assert.equal(manager.get('job-1')?.status, 'cancelled')
  release()
})

test('a merging download can finish normally', async () => {
  const executor: DownloadExecutor = async (_record, context) => {
    await context.reportProgress({ receivedBytes: 10, phase: 'merging', filePath: '/f/a.mp4', partialPath: '/f/a.mp4.part' })
    return { filePath: '/f/a.mp4', partialPath: null, receivedBytes: 10, totalBytes: 10 }
  }
  const manager = new DownloadManager(new MemoryRepository(), executor)
  await manager.initialize()
  await manager.add(queuedRecord())
  await until(() => manager.get('job-1')?.status === 'completed')
  assert.equal(manager.get('job-1')?.filePath, '/f/a.mp4')
})

test('invalid progress changes are rejected', async () => {
  let failure: unknown = null
  const executor: DownloadExecutor = async (_record, context) => {
    try {
      await context.reportProgress({ receivedBytes: 1, fileName: 'x.mkv' })
    } catch (error) {
      failure = error
    }
    return { filePath: '/f/a.mp4' }
  }
  const manager = new DownloadManager(new MemoryRepository(), executor)
  await manager.initialize()
  await manager.add(queuedRecord())
  await until(() => manager.get('job-1')?.status === 'completed')
  assert.ok(failure instanceof TypeError)
})

// ------------------------------------------------------- embedded players

test('embedded YouTube iframes become watch-page candidates with the host page as referer', () => {
  const page = 'https://student.example.lk/lessons/807#top'
  const candidates = embeddedPlayerCandidates(
    [
      'about:blank',
      'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&enablejsapi=1',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      'https://ads.example.test/frame',
      'https://www.youtube.com/embed/videoseries?list=PLabcdefghijk',
      'https://www.youtube.com/embed/notanid',
      'https://player.vimeo.com/video/76979871?h=abc'
    ],
    page
  )
  assert.deepEqual(candidates.map((candidate) => candidate.url), [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://www.youtube.com/playlist?list=PLabcdefghijk',
    'https://player.vimeo.com/video/76979871?h=abc'
  ])
  assert.ok(candidates.every((candidate) => candidate.referer === 'https://student.example.lk/lessons/807'))
  assert.deepEqual(embeddedPlayerCandidates([], page), [])
  assert.equal(refererFor('file:///x'), null)
})

test('the referer round-trips through the source URL and is validated', () => {
  const stored = withReferer('https://www.youtube.com/watch?v=abc', 'https://student.example.lk/lessons/807?x=1&y=2')
  assert.ok(stored.startsWith('https://www.youtube.com/watch?v=abc#velo_referer='))
  assert.deepEqual(splitReferer(stored), {
    url: 'https://www.youtube.com/watch?v=abc',
    referer: 'https://student.example.lk/lessons/807?x=1&y=2'
  })
  assert.equal(withReferer('https://example.test/a', null), 'https://example.test/a')
  assert.deepEqual(splitReferer('https://example.test/a'), { url: 'https://example.test/a', referer: null })
  assert.equal(splitReferer('https://example.test/a#velo_referer=javascript%3Aalert(1)').referer, null)
  assert.equal(splitReferer('https://example.test/a#velo_referer=https%3A%2F%2Fu%3Ap%40h.test%2F').referer, null)
})

test('referer reaches the command line for probes and downloads', () => {
  const common = { cacheDir: '/c', ffmpegPath: null, jsRuntime: null, referer: 'https://host.example/lesson' }
  const probe = buildProbeArguments({ ...common, url: 'https://www.youtube.com/watch?v=abc' })
  assert.deepEqual(probe.slice(probe.indexOf('--referer'), probe.indexOf('--referer') + 2), ['--referer', 'https://host.example/lesson'])
  const download = buildDownloadArguments({
    ...common, url: 'https://www.youtube.com/watch?v=abc', workDir: '/w', plan: { mode: 'video', extension: 'mp4', maxHeight: null }
  })
  assert.ok(download.includes('--referer'))
  assert.ok(!buildProbeArguments({ ...common, referer: null, url: 'https://example.test/' }).includes('--referer'))
})

test('probeAll lists every working source, longest first, and prefers a specific error', async () => {
  const calls: string[] = []
  const trailer = { ...youtubeLike, title: 'A trailer', duration: 150 }
  const movie = { ...youtubeLike, title: 'index', duration: 5603 }
  const service = new ExtractorService({
    resolve: () => ({ ytDlpPath: '/fake/yt-dlp', ffmpegPath: null, jsRuntime: null }),
    cacheDir: '/c',
    fetch: async () => new Response('', { status: 404 }),
    runJson: async (_exe, args) => {
      const url = args.at(-1) as string
      calls.push(url)
      if (url.includes('/watch')) return JSON.stringify(trailer)
      if (url.includes('master.m3u8')) return JSON.stringify(movie)
      throw new Error('No downloadable video was found on this page. If the video is only visible after you sign in, VELO cannot see it.')
    }
  })

  const views = await service.probeAll(
    [
      { url: 'https://www.youtube.com/watch?v=abc', referer: 'https://host.example/movie', origin: 'embedded' },
      { url: 'https://cdn.example/master.m3u8', referer: 'https://host.example/movie', origin: 'detected' },
      { url: 'https://host.example/movie', referer: null, origin: 'page' },
      { url: 'https://cdn.example/master.m3u8', referer: 'https://host.example/movie', origin: 'detected' }
    ],
    { titleHint: 'Twisted (2026)' }
  )
  assert.equal(calls.length, 3, 'duplicates are probed once')
  assert.deepEqual(views.map((view) => view.origin), ['detected', 'embedded'])
  assert.equal(views[0]?.title, 'Twisted (2026)', 'a raw stream takes the page title')
  assert.equal(views[1]?.title, 'A trailer', 'an embedded player keeps its own title')
  assert.ok((views[0]?.durationSeconds ?? 0) > (views[1]?.durationSeconds ?? 0))

  const [record] = service.createRecords(views[0]?.probeId ?? '', 'v-best')
  assert.match(record?.sourceUrl ?? '', /#velo_referer=https%3A%2F%2Fhost\.example%2Fmovie&velo_cover=https%3A%2F%2Fimg\.test%2Fsmall\.jpg$/)

  const failing = new ExtractorService({
    resolve: () => ({ ytDlpPath: '/fake/yt-dlp', ffmpegPath: null, jsRuntime: null }),
    cacheDir: '/c',
    fetch: async () => new Response('', { status: 404 }),
    runJson: async (_exe, args) => {
      throw new Error((args.at(-1) as string).includes('/watch') ? 'This video needs a login or membership, which VELO does not use.' : 'No downloadable video was found on this page.')
    }
  })
  await assert.rejects(
    failing.probeAll([
      { url: 'https://www.youtube.com/watch?v=zzz', referer: null },
      { url: 'https://host.example/lessons/1', referer: null }
    ]),
    /login or membership/
  )
  await assert.rejects(failing.probeAll([]), /Open a web page/)
})

test('detectedMediaCandidates puts manifests first, drops duplicates and blobs, and sets the referer', () => {
  const page = 'https://cinevibes.example/movie/twisted#player'
  const result = detectedMediaCandidates(
    [
      { url: 'https://cdn.example/clip.mp4', source: 'html5', container: 'mp4', durationSeconds: 30 },
      { url: 'https://cdn.example/master.m3u8?t=1#x', source: 'hls', container: null, durationSeconds: null },
      { url: 'https://cdn.example/master.m3u8?t=1', source: 'hls', container: null, durationSeconds: null },
      { url: 'blob:https://cinevibes.example/abc', source: 'html5', container: null, durationSeconds: 5603 }
    ],
    page
  )
  assert.deepEqual(result.map((entry) => entry.url), ['https://cdn.example/master.m3u8?t=1', 'https://cdn.example/clip.mp4'])
  assert.ok(result.every((entry) => entry.origin === 'detected' && entry.referer === 'https://cinevibes.example/movie/twisted'))
})

test('network detection finds disguised manifests by address hint or Content-Type, with or without a frame', () => {
  const hint = parseNetworkMediaRequest({ url: 'https://cdn.example/hls/master.m3u8/tok123', resourceType: 'xhr', frameId: null })
  assert.equal(hint?.source, 'hls')
  const query = parseNetworkMediaRequest({ url: 'https://cdn.example/p?file=a.mpd&x=1', resourceType: 'xhr' })
  assert.equal(query?.source, 'dash')
  assert.equal(parseNetworkMediaRequest({ url: 'https://cdn.example/app.m3u8x.js', resourceType: 'script' }), null)

  const typed = parseNetworkMediaResponse({
    url: 'https://cdn.example/api/stream?id=5', resourceType: 'xhr', frameId: null, contentType: 'application/vnd.apple.mpegurl; charset=utf-8'
  })
  assert.equal(typed?.source, 'hls')
  assert.equal(parseNetworkMediaResponse({ url: 'https://cdn.example/a', resourceType: 'xhr', contentType: 'application/dash+xml' })?.source, 'dash')
  assert.equal(parseNetworkMediaResponse({ url: 'https://cdn.example/a', resourceType: 'xhr', contentType: 'text/html' }), null)
  assert.equal(parseNetworkMediaResponse({ url: 'blob:https://x/1', resourceType: 'xhr', contentType: 'application/x-mpegurl' }), null)
})

test('probeAll fills a missing length from the page player and drops duplicate videos', async () => {
  const trailer = { ...youtubeLike, title: 'Trailer', duration: 117 }
  const unknownLength = { ...youtubeLike, title: 'index', duration: null }
  const service = new ExtractorService({
    resolve: () => ({ ytDlpPath: '/fake/yt-dlp', ffmpegPath: null, jsRuntime: null }),
    cacheDir: '/c',
    fetch: async () => new Response('', { status: 404 }),
    runJson: async (_exe, args) => JSON.stringify((args.at(-1) as string).includes('.m3u8') ? unknownLength : trailer)
  })
  const views = await service.probeAll(
    [
      { url: 'https://www.youtube.com/watch?v=a', referer: null, origin: 'embedded' },
      { url: 'https://www.youtube.com/embed/a', referer: null, origin: 'embedded' },
      { url: 'https://cdn.example/x.m3u8', referer: 'https://h.example/m', origin: 'detected' }
    ],
    { titleHint: 'The Movie', durationHint: 6037 }
  )
  assert.equal(views.length, 2, 'the trailer appears once')
  assert.equal(views[0]?.title, 'The Movie')
  assert.equal(views[0]?.durationSeconds, 6037)
  assert.equal(views[1]?.durationSeconds, 117)
})

test('the Origin header accompanies the Referer', () => {
  const args = buildProbeArguments({ cacheDir: '/c', ffmpegPath: null, jsRuntime: null, referer: 'https://h.example/lesson?x=1', url: 'https://cdn.example/x.m3u8' })
  assert.ok(args.includes('Origin:https://h.example'))
})

test('a referer-guarded plain MP4 is probed and downloaded by VELO itself, no extraction engine', async (t) => {
  const { createServer } = await import('node:http')
  const { mkdtemp, readFile, rm } = await import('node:fs/promises')
  const os = await import('node:os')
  const pathModule = await import('node:path')
  const { DownloadFileManager } = await import('../src/main/downloads/DownloadFileManager.ts')
  const { createHttpDownloadExecutor } = await import('../src/main/downloads/HttpDownloadExecutor.ts')
  const { createUniversalExecutor, usesDirectHttp } = await import('../src/main/downloads/createUniversalExecutor.ts')

  const header = Buffer.from('000000186674797069736f6d0000020069736f6d6d703431', 'hex')
  const body = Buffer.concat([header, Buffer.alloc(50_000, 7)])
  const seen: Array<string | undefined> = []
  const server = createServer((req, res) => {
    seen.push(req.headers.referer)
    if (!String(req.headers.referer ?? '').startsWith('http://movies.test/')) {
      res.writeHead(403).end()
      return
    }
    const range = /bytes=(\d+)-(\d*)/.exec(String(req.headers.range ?? ''))
    if (range) {
      const start = Number(range[1])
      const end = range[2] === '' ? body.length - 1 : Math.min(Number(range[2]), body.length - 1)
      res.writeHead(206, { 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': end - start + 1, 'accept-ranges': 'bytes' })
      res.end(body.subarray(start, end + 1))
    } else {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': body.length, 'accept-ranges': 'bytes' })
      res.end(body)
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const port = (server.address() as { port: number }).port
  const url = `http://127.0.0.1:${port}/download/movie-720p.mp4`

  const service = new ExtractorService({
    resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }),
    cacheDir: '/c'
  })
  const views = await service.probeAll(
    [{ url, referer: 'http://movies.test/movie/x', origin: 'detected' }],
    { titleHint: 'The Movie (2026)', durationHint: 6037 }
  )
  assert.equal(views.length, 1)
  assert.equal(views[0]?.durationSeconds, 6037)
  assert.equal(views[0]?.options[0]?.estimatedBytes, body.length)

  const [record] = service.createRecords(views[0]?.probeId ?? '', 'v-direct')
  assert.ok(record)
  assert.equal(record.container, 'mp4')
  assert.match(record.sourceUrl, /#velo_referer=/)
  assert.ok(usesDirectHttp(record), 'a plain file with a referer uses the HTTP executor')

  const directory = await mkdtemp(pathModule.join(os.tmpdir(), 'velo-direct-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const fileManager = new DownloadFileManager(directory)
  let extractorUsed = false
  const executor = createUniversalExecutor({
    http: createHttpDownloadExecutor({ fileManager }),
    extractor: async () => { extractorUsed = true }
  })
  const controller = new AbortController()
  const progress: unknown[] = []
  await executor({ ...record, status: 'downloading' }, {
    signal: controller.signal,
    reportProgress: async (update) => { progress.push(update) },
    flushProgress: async (update) => { progress.push(update) }
  })
  assert.equal(extractorUsed, false)
  assert.ok(seen.every((value) => value?.startsWith('http://movies.test/')), 'every request carried the referer')
  assert.ok(seen.length >= 2)
})

test('the certificate fallback retries only certificate failures', async () => {
  const { createFallbackFetch, isCertificateError } = await import('../src/main/downloads/fallbackFetch.ts')
  const certificate = Object.assign(new TypeError('fetch failed'), { cause: { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' } })
  assert.ok(isCertificateError(certificate))
  assert.ok(!isCertificateError(new Error('socket hang up')))
  const ok = new Response('x')
  const viaFallback = createFallbackFetch((async () => { throw certificate }) as typeof fetch, (async () => ok) as typeof fetch)
  assert.equal(await viaFallback('https://a.test/'), ok)
  const plain = createFallbackFetch((async () => { throw new Error('refused') }) as typeof fetch, (async () => ok) as typeof fetch)
  await assert.rejects(plain('https://a.test/'), /refused/)
})

test('the fallback fetch retries a refused (403) request through the browser session', async () => {
  const { createFallbackFetch } = await import('../src/main/downloads/fallbackFetch.ts')
  const calls: string[] = []
  const primary = (async () => { calls.push('node'); return new Response('no', { status: 403 }) }) as typeof fetch
  const browser = (async () => { calls.push('browser'); return new Response('yes', { status: 200 }) }) as typeof fetch
  const robust = createFallbackFetch(primary, browser, { retryStatuses: [401, 403] })
  assert.equal((await robust('https://a.test/')).status, 200)
  assert.deepEqual(calls, ['node', 'browser'])
  const plain = createFallbackFetch(primary, browser)
  assert.equal((await plain('https://a.test/')).status, 403, 'no retry unless asked')
})

test('requests look like a browser: user agent, site-only referer first, full page second', async () => {
  const { withRefererFetch, createFallbackFetch } = await import('../src/main/downloads/fallbackFetch.ts')
  const seenHeaders: Array<{ referer: string | null; agent: string | null; origin: string | null }> = []
  const base = (async (_input: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    seenHeaders.push({ referer: headers.get('referer'), agent: headers.get('user-agent'), origin: headers.get('origin') })
    return new Response('', { status: seenHeaders.length === 1 ? 403 : 200 })
  }) as typeof fetch
  const response = await withRefererFetch(base, 'https://site.test/movie/x')('https://cdn.test/a.mp4')
  assert.equal(response.status, 200)
  assert.deepEqual(seenHeaders.map((entry) => entry.referer), ['https://site.test/', 'https://site.test/movie/x'])
  assert.ok(seenHeaders.every((entry) => /Chrome\//.test(entry.agent ?? '') && !/node/i.test(entry.agent ?? '')))
  assert.ok(seenHeaders.every((entry) => entry.origin === null), 'no Origin on a plain media request')

  // A failing browser-session retry must not hide the server's real answer.
  const refused = createFallbackFetch(
    (async () => new Response('', { status: 403 })) as typeof fetch,
    (async () => { throw new Error('net::ERR_BLOCKED_BY_CLIENT') }) as typeof fetch,
    { retryStatuses: [403] }
  )
  assert.equal((await refused('https://a.test/')).status, 403)
})

test('the browser engine downloads a file the plain downloader is refused, reusing its file slot', async (t) => {
  const { EventEmitter } = await import('node:events')
  const { mkdtemp, readFile, rm, writeFile, stat } = await import('node:fs/promises')
  const os = await import('node:os')
  const pathModule = await import('node:path')
  const { DownloadFileManager } = await import('../src/main/downloads/DownloadFileManager.ts')
  const { BrowserDownloadBroker, createBrowserDownloadExecutor } = await import('../src/main/downloads/BrowserDownloadExecutor.ts')
  const { createUniversalExecutor } = await import('../src/main/downloads/createUniversalExecutor.ts')

  const directory = await mkdtemp(pathModule.join(os.tmpdir(), 'velo-browser-dl-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const fileManager = new DownloadFileManager(directory)

  const started: Array<{ url: string; headers: Record<string, string> }> = []
  const broker: InstanceType<typeof BrowserDownloadBroker> = new BrowserDownloadBroker((url, headers) => {
    started.push({ url, headers })
    // Behave like Electron: announce the item, then write the file and finish.
    setTimeout(() => {
      const item = Object.assign(new EventEmitter(), {
        savePath: '',
        getURLChain: () => [url],
        getTotalBytes: () => 11,
        getReceivedBytes: () => 11,
        setSavePath(p: string) { this.savePath = p },
        cancel() {}
      })
      assert.equal(broker.claim(item as never), true)
      void writeFile(item.savePath, 'hello world').then(() => {
        item.emit('updated', {}, 'progressing')
        item.emit('done', {}, 'completed')
      })
    }, 5)
  })
  const browser = createBrowserDownloadExecutor({ fileManager, broker })

  const refusedByHttp = async (record: { sourceUrl: string }, context: { reportProgress: (u: never) => Promise<void> }) => {
    const paths = await fileManager.prepare('movie.mp4')
    await context.reportProgress({ receivedBytes: 0, totalBytes: null, filePath: paths.filePath, partialPath: paths.partialPath } as never)
    throw new Error('The download server returned HTTP status 403.')
  }
  const executor = createUniversalExecutor({
    http: refusedByHttp as never,
    extractor: async () => { throw new Error('the engine must not be used') },
    browser
  })
  const controller = new AbortController()
  const progress: Array<Record<string, unknown>> = []
  const record = {
    id: 'r1', sourceUrl: 'https://cdn.test/download/movie.mp4#velo_referer=' + encodeURIComponent('https://site.test/movie/x'),
    fileName: 'movie.mp4', filePath: null, partialPath: null, thumbnailUrl: null, resolution: null, container: 'mp4',
    totalBytes: null, receivedBytes: 0, etag: null, lastModified: null, acceptRanges: null, status: 'downloading',
    errorMessage: null, createdAt: 1, updatedAt: 1, completedAt: null
  }
  const result = await executor(record as never, {
    signal: controller.signal,
    reportProgress: async (update) => { progress.push(update as never) },
    flushProgress: async () => {}
  })
  assert.equal(started.length, 1)
  assert.equal(started[0]?.url, 'https://cdn.test/download/movie.mp4')
  assert.equal(started[0]?.headers.Referer, 'https://site.test/movie/x')
  assert.equal(await readFile(result.filePath, 'utf8'), 'hello world')
  assert.equal((await stat(result.filePath)).size, 11)
  const { readdir } = await import('node:fs/promises')
  assert.deepEqual((await readdir(directory)).filter((name) => name.endsWith('.part')), [], 'no leftover placeholder')
})

test('every option id the service offers passes the add-request security check', async () => {
  const { extractorAddRequestSchema } = await import('../src/shared/schemas.ts')
  for (const optionId of ['v-best', 'v-1080', 'a-m4a', 'a-mp3', 'v-direct']) {
    assert.ok(extractorAddRequestSchema.safeParse({ probeId: 'abc-123', optionId }).success, optionId)
  }
})

test('the engine chain switches to the next engine, skips missing ones and keeps resumable progress', async () => {
  const { createUniversalExecutor, engineOrder } = await import('../src/main/downloads/createUniversalExecutor.ts')
  const { EngineSkipped } = await import('../src/main/downloads/FfmpegDownloadExecutor.ts')
  assert.deepEqual(engineOrder({ sourceUrl: 'https://c.test/a.mp4', container: 'mp4' }), ['http', 'browser', 'yt-dlp', 'ffmpeg'])
  assert.deepEqual(engineOrder({ sourceUrl: 'https://c.test/p/master.m3u8?x=1', container: 'mp4' }), ['yt-dlp', 'ffmpeg'])
  assert.deepEqual(engineOrder({ sourceUrl: 'https://www.youtube.com/watch?v=a', container: 'mp4' }), ['yt-dlp'])

  const record = { sourceUrl: 'https://c.test/a.mp4', container: 'mp4', filePath: null, partialPath: null } as never
  const context = { signal: new AbortController().signal, reportProgress: async () => {}, flushProgress: async () => {} } as never
  const result = (name: string) => ({ filePath: name, partialPath: null }) as never

  const calls: string[] = []
  const logs: string[] = []
  const executor = createUniversalExecutor({
    http: async () => { calls.push('http'); throw new Error('The download server returned HTTP status 403.') },
    browser: async () => { calls.push('browser'); throw new Error('The video server did not allow the download, or the connection was lost.') },
    extractor: async () => { calls.push('yt-dlp'); throw new EngineSkipped('yt-dlp missing') },
    ffmpeg: async () => { calls.push('ffmpeg'); return result('done.mp4') },
    log: (message) => logs.push(message)
  })
  assert.equal((await executor(record, context) as { filePath: string }).filePath, 'done.mp4')
  assert.deepEqual(calls, ['http', 'browser', 'yt-dlp', 'ffmpeg'])
  assert.equal(logs.length, 3)

  // Every engine fails: the first (most relevant) reason is reported.
  const failing = createUniversalExecutor({
    http: async () => { throw new Error('The download server returned HTTP status 403.') },
    browser: async () => { throw new Error('browser failed') },
    extractor: async () => { throw new Error('yt-dlp failed') },
    ffmpeg: async () => { throw new Error('ffmpeg failed') },
    log: () => {}
  })
  await assert.rejects(failing(record, context), /HTTP status 403/)

  // A download that already received data and then loses its connection is not restarted elsewhere.
  const partial: string[] = []
  const resumable = createUniversalExecutor({
    http: async (_record, ctx) => { partial.push('http'); await ctx.reportProgress({ receivedBytes: 5000 } as never); throw new Error('read ECONNRESET') },
    browser: async () => { partial.push('browser'); return result('x') },
    extractor: async () => result('x'),
    log: () => {}
  })
  await assert.rejects(resumable(record, context), /ECONNRESET/)
  assert.deepEqual(partial, ['http'])
})
