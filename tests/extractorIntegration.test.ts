import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { DownloadFileManager } from '../src/main/downloads/DownloadFileManager.ts'
import { DownloadManager } from '../src/main/downloads/DownloadManager.ts'
import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadRepository } from '../src/main/downloads/DownloadRepository.ts'
import { createExtractorDownloadExecutor } from '../src/main/downloads/ExtractorDownloadExecutor.ts'
import { createUniversalExecutor } from '../src/main/downloads/createUniversalExecutor.ts'
import { resolveExtractor } from '../src/main/extractor/binaries.ts'
import { ExtractorService } from '../src/main/extractor/ExtractorService.ts'

/**
 * End-to-end tests with the real yt-dlp and FFmpeg against a local test server.
 * They are skipped automatically when either tool is not installed.
 */
const tools = resolveExtractor({ binDir: null })
const skip = tools.ytDlpPath === null || tools.ffmpegPath === null
  ? 'yt-dlp and ffmpeg must be installed (or run "npm run fetch-binaries")'
  : false

class MemoryRepository implements DownloadRepository {
  readonly rows = new Map<string, DownloadRecord>()
  async list(): Promise<DownloadRecord[]> {
    return [...this.rows.values()].map((record) => ({ ...record }))
  }
  async get(id: string): Promise<DownloadRecord | null> {
    const record = this.rows.get(id)
    return record ? { ...record } : null
  }
  async upsert(record: DownloadRecord): Promise<void> {
    this.rows.set(record.id, { ...record })
  }
  async remove(id: string): Promise<void> {
    this.rows.delete(id)
  }
  async close(): Promise<void> {}
}

let root = ''
let server: Server
let baseUrl = ''
let filesDir = ''

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t'
}

function ffmpeg(args: string[]): void {
  const result = spawnSync(tools.ffmpegPath as string, ['-y', '-loglevel', 'error', ...args], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${result.stderr}`)
}

before(async () => {
  if (skip) return
  root = await mkdtemp(join(tmpdir(), 'velo-extractor-'))
  filesDir = join(root, 'files')
  const media = join(root, 'media')
  await mkdir(join(media, 'hls'), { recursive: true })

  ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x240:rate=15',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(media, 'small.mp4')
  ])
  // A larger file so pause/resume has time to happen while the server throttles it.
  ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=duration=12:size=640x480:rate=25',
    '-f', 'lavfi', '-i', 'sine=frequency=330:duration=12',
    '-c:v', 'libx264', '-b:v', '1500k', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(media, 'large.mp4')
  ])
  ffmpeg([
    '-i', join(media, 'small.mp4'), '-c', 'copy', '-f', 'hls', '-hls_time', '1', '-hls_list_size', '0',
    '-hls_segment_filename', join(media, 'hls', 'seg%d.ts'), join(media, 'hls', 'index.m3u8')
  ])

  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    let file: string | null = null
    let throttle = false
    if (url.pathname === '/watch') file = join(media, 'small.mp4')
    else if (url.pathname === '/guarded') {
      // Like an embed-restricted video: only served to the site that embeds it.
      if (!(request.headers.referer ?? '').startsWith('http://lessons.test/')) {
        response.writeHead(403).end('forbidden')
        return
      }
      file = join(media, 'small.mp4')
    }
    else if (url.pathname === '/slow') {
      file = join(media, 'large.mp4')
      throttle = true
    } else if (url.pathname.startsWith('/hls/')) file = join(media, url.pathname.slice(1))
    if (file === null || url.pathname.includes('..')) {
      response.writeHead(404).end('not found')
      return
    }

    try {
      const info = await stat(file)
      const type = MIME[extname(file)] ?? 'application/octet-stream'
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
      const start = range ? Number(range[1]) : 0
      const end = range && range[2] ? Number(range[2]) : info.size - 1
      const headers: Record<string, string | number> = {
        'Content-Type': type,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1
      }
      if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`
      response.writeHead(range ? 206 : 200, headers)
      if (request.method === 'HEAD') {
        response.end()
        return
      }
      const stream = createReadStream(file, { start, end, highWaterMark: throttle ? 16 * 1024 : 64 * 1024 })
      if (!throttle) {
        stream.pipe(response)
        return
      }
      // About 400 KB/s so a 2+ MB file takes several seconds.
      stream.on('data', (chunk) => {
        stream.pause()
        response.write(chunk)
        setTimeout(() => stream.resume(), 40)
      })
      stream.on('end', () => response.end())
      response.on('close', () => stream.destroy())
    } catch {
      response.writeHead(404).end('not found')
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  if (skip) return
  server?.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await rm(root, { recursive: true, force: true })
})

interface Harness {
  manager: DownloadManager
  service: ExtractorService
  fileManager: DownloadFileManager
  statuses: Map<string, string[]>
}

async function createHarness(name: string): Promise<Harness> {
  const fileManager = new DownloadFileManager(join(filesDir, name))
  const resolve = () => resolveExtractor({ binDir: null })
  const manager = new DownloadManager(
    new MemoryRepository(),
    createUniversalExecutor({
      http: async () => {
        throw new Error('the HTTP executor must not be used for extractor jobs')
      },
      extractor: createExtractorDownloadExecutor({
        fileManager,
        resolve,
        cacheDir: join(root, 'cache'),
        checkpointIntervalMs: 100
      })
    })
  )
  await manager.initialize()
  const statuses = new Map<string, string[]>()
  manager.subscribe((items) => {
    for (const item of items) {
      const list = statuses.get(item.id) ?? []
      if (list.at(-1) !== item.status) list.push(item.status)
      statuses.set(item.id, list)
    }
  })
  return { manager, fileManager, statuses, service: new ExtractorService({ resolve, cacheDir: join(root, 'cache') }) }
}

async function waitFor<T>(label: string, read: () => T | null | false, timeoutMs = 60_000): Promise<T> {
  const started = Date.now()
  for (;;) {
    const value = read()
    if (value !== null && value !== false) return value
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

function probeDuration(path: string): number {
  const result = spawnSync(tools.ffmpegPath as string, ['-i', path, '-f', 'null', '-'], { encoding: 'utf8' })
  const match = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(result.stderr)
  if (!match) throw new Error(`ffmpeg could not read ${path}: ${result.stderr.slice(-300)}`)
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
}

test('reports a usable engine status', { skip }, async () => {
  const { service } = await createHarness('status')
  const status = await service.getStatus()
  assert.equal(status.available, true)
  assert.match(status.ytDlpVersion ?? '', /^\d{4}\.\d{2}\.\d{2}/)
  assert.equal(status.ffmpegAvailable, true)
})

test('probes a page link and downloads it as MP4 through the extractor', { skip }, async () => {
  const { manager, service, fileManager, statuses } = await createHarness('video')
  const view = await service.probe(`${baseUrl}/watch?v=demo1`)

  assert.equal(view.kind, 'video')
  assert.ok(view.options.some((option) => option.kind === 'video'), 'offers a video quality')
  assert.ok(view.options.some((option) => option.id === 'a-mp3'), 'offers audio')
  assert.ok(!JSON.stringify(view).includes('127.0.0.1'), 'no source URL reaches the renderer view')

  const videoOption = view.options.find((option) => option.kind === 'video')
  assert.ok(videoOption)
  const records = service.createRecords(view.probeId, videoOption.id)
  assert.equal(records.length, 1)
  const [record] = records as [DownloadRecord]
  assert.equal(record.container, 'mp4')

  await manager.add(record)
  const done = await waitFor('completion', () => {
    const item = manager.get(record.id)
    if (item?.status === 'failed') throw new Error(`download failed: ${item.errorMessage}`)
    return item?.status === 'completed' ? item : null
  })

  assert.ok(done.filePath?.endsWith('.mp4'))
  assert.ok(probeDuration(done.filePath as string) > 2.5, 'the saved file is a playable ~3 s video')
  assert.equal(done.receivedBytes, (await stat(done.filePath as string)).size)
  assert.equal(done.totalBytes, done.receivedBytes)

  const root = await fileManager.getDirectory()
  assert.deepEqual((await readdir(root)).filter((name) => name.endsWith('.part') || name.endsWith('.work')), [])
  assert.ok(statuses.get(record.id)?.includes('downloading'))
})

test('converts to MP3 when audio-only is chosen', { skip }, async () => {
  const { manager, service, statuses } = await createHarness('audio')
  const view = await service.probe(`${baseUrl}/watch?v=demo2`)
  const [record] = service.createRecords(view.probeId, 'a-mp3') as [DownloadRecord]
  assert.equal(record.container, 'mp3')

  await manager.add(record)
  const done = await waitFor('audio completion', () => {
    const item = manager.get(record.id)
    if (item?.status === 'failed') throw new Error(`download failed: ${item.errorMessage}`)
    return item?.status === 'completed' ? item : null
  })
  assert.ok(done.filePath?.endsWith('.mp3'))
  assert.ok(probeDuration(done.filePath as string) > 2.5)
  assert.ok(statuses.get(record.id)?.includes('merging'), 'shows the Merging phase while FFmpeg converts')
})

test('downloads an HLS stream', { skip }, async () => {
  const { manager, service } = await createHarness('hls')
  const view = await service.probe(`${baseUrl}/hls/index.m3u8`)
  const option = view.options.find((candidate) => candidate.kind === 'video')
  assert.ok(option, 'HLS exposes a video option')
  const [record] = service.createRecords(view.probeId, option.id) as [DownloadRecord]
  assert.match(record.sourceUrl, /index\.m3u8$/)

  await manager.add(record)
  const done = await waitFor('HLS completion', () => {
    const item = manager.get(record.id)
    if (item?.status === 'failed') throw new Error(`download failed: ${item.errorMessage}`)
    return item?.status === 'completed' ? item : null
  })
  assert.ok(done.filePath && /\.(mp4)$/.test(done.filePath))
  assert.ok(probeDuration(done.filePath) > 2.5)
})

test('pauses, resumes and finishes a slow download', { skip }, async () => {
  const { manager, service, fileManager } = await createHarness('resume')
  const view = await service.probe(`${baseUrl}/slow?v=big`)
  const option = view.options.find((candidate) => candidate.kind === 'video')
  assert.ok(option)
  const [record] = service.createRecords(view.probeId, option.id) as [DownloadRecord]
  await manager.add(record)

  await waitFor('some progress', () => {
    const item = manager.get(record.id)
    if (item?.status === 'failed') throw new Error(`download failed: ${item.errorMessage}`)
    return item?.status === 'downloading' && item.receivedBytes > 100_000 ? item : null
  })
  await manager.pause(record.id)
  const paused = manager.get(record.id)
  assert.equal(paused?.status, 'paused')
  const bytesAtPause = paused?.receivedBytes ?? 0
  assert.ok(bytesAtPause > 0)

  const root = await fileManager.getDirectory()
  assert.ok((await readdir(root)).some((name) => name.endsWith('.work')), 'scratch data is kept for resume')

  await manager.resume(record.id)
  const done = await waitFor('resumed completion', () => {
    const item = manager.get(record.id)
    if (item?.status === 'failed') throw new Error(`download failed: ${item.errorMessage}`)
    return item?.status === 'completed' ? item : null
  }, 90_000)
  assert.ok(probeDuration(done.filePath as string) > 11)
  assert.ok(done.receivedBytes >= bytesAtPause)
})

test('cancel removes the partial data', { skip }, async () => {
  const { manager, service, fileManager } = await createHarness('cancel')
  const view = await service.probe(`${baseUrl}/slow?v=cancel`)
  const option = view.options.find((candidate) => candidate.kind === 'video')
  assert.ok(option)
  const [record] = service.createRecords(view.probeId, option.id) as [DownloadRecord]
  await manager.add(record)

  await waitFor('some progress', () => {
    const item = manager.get(record.id)
    return item?.status === 'downloading' && item.receivedBytes > 50_000 ? item : null
  })
  await manager.cancel(record.id)
  assert.equal(manager.get(record.id)?.status, 'cancelled')

  const root = await fileManager.getDirectory()
  assert.deepEqual((await readdir(root)).filter((name) => name.endsWith('.work')), [])
})

test('turns a failing link into a readable error without leaking the URL', { skip }, async () => {
  const { manager, service } = await createHarness('missing')
  await assert.rejects(service.probe(`${baseUrl}/nothing-here`), (error: Error) => {
    assert.ok(error.message.length > 0)
    assert.ok(!error.message.includes('127.0.0.1'))
    return true
  })

  // A record whose page disappears after probing must fail cleanly, not hang.
  const view = await service.probe(`${baseUrl}/watch?v=gone`)
  const [record] = service.createRecords(view.probeId, 'a-m4a') as [DownloadRecord]
  const broken: DownloadRecord = { ...record, sourceUrl: `${baseUrl}/nothing-here`, id: 'broken-1' }
  await manager.add(broken)
  const failed = await waitFor('failure', () => {
    const item = manager.get('broken-1')
    return item?.status === 'failed' ? item : null
  })
  assert.ok(failed.errorMessage && failed.errorMessage.length > 0)
  assert.ok(!failed.errorMessage.includes('127.0.0.1'))
})

test('passes the embedding page as the Referer for restricted videos', { skip }, async () => {
  const { manager, service } = await createHarness('referer')

  // Without the referer the video is refused.
  await assert.rejects(service.probe(`${baseUrl}/guarded?v=1`))

  const view = await service.probe(`${baseUrl}/guarded?v=1`, { referer: 'http://lessons.test/lessons/807#player' })
  const [record] = service.createRecords(view.probeId, 'a-m4a') as [DownloadRecord]
  assert.match(record.sourceUrl, /#velo_referer=http/, 'the referer travels with the download')

  await manager.add(record)
  const done = await waitFor('referer download', () => {
    const item = manager.get(record.id)
    if (item?.status === 'failed') throw new Error(`download failed: ${item.errorMessage}`)
    return item?.status === 'completed' ? item : null
  })
  assert.ok(done.filePath?.endsWith('.m4a'))
  assert.ok(probeDuration(done.filePath as string) > 2.5)
})

test('the FFmpeg engine downloads an HLS stream when yt-dlp cannot', { skip }, async () => {
  const { createFfmpegDownloadExecutor } = await import('../src/main/downloads/FfmpegDownloadExecutor.ts')
  const fileManager = new DownloadFileManager(join(filesDir, 'ffmpeg-engine'))
  const resolve = () => resolveExtractor({ binDir: null })
  const service = new ExtractorService({ resolve, cacheDir: join(root, 'cache') })
  const view = await service.probe(`${baseUrl}/hls/index.m3u8`)
  const option = view.options.find((candidate) => candidate.kind === 'video')
  assert.ok(option)
  const [record] = service.createRecords(view.probeId, option.id) as [DownloadRecord]

  const logs: string[] = []
  const manager = new DownloadManager(
    new MemoryRepository(),
    createUniversalExecutor({
      http: async () => { throw new Error('unused') },
      extractor: async () => { throw new Error('yt-dlp is not able to read this stream') },
      ffmpeg: createFfmpegDownloadExecutor({ fileManager, resolve }),
      log: (message) => logs.push(message)
    })
  )
  await manager.initialize()
  await manager.add(record)
  const done = await waitFor('FFmpeg engine completion', () => {
    const item = manager.get(record.id)
    if (item?.status === 'failed') throw new Error(`download failed: ${item.errorMessage}`)
    return item?.status === 'completed' ? item : null
  })
  assert.ok(done.filePath && /\.mp4$/.test(done.filePath))
  assert.ok(probeDuration(done.filePath) > 2.5)
  assert.ok(logs.some((line) => /yt-dlp failed.*trying the FFmpeg/.test(line)), logs.join('|'))
})
