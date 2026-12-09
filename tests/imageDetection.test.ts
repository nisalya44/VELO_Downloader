import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DownloadFileManager } from '../src/main/downloads/DownloadFileManager.ts'
import type { DownloadExecutionContext, DownloadExecutor } from '../src/main/downloads/DownloadManager.ts'
import { buildImageConvertArguments, createImageExecutor } from '../src/main/downloads/createImageExecutor.ts'
import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import { ImageService } from '../src/main/images/ImageService.ts'
import { detectImageExtension, readImageJob, withImageJob } from '../src/main/images/imageJob.ts'
import { imageBaseName, PAGE_IMAGE_SCRIPT, parsePageImages } from '../src/main/images/pageImages.ts'

// A real 64x48 PNG: a red left half and a fully transparent right half.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAYAAAChS3wfAAAAWUlEQVR4nO3QAQkAQAgEwYtj/zx2+beFIAO7BSZd9TZPps0BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAewAfgPD9DzwgkC8AAAAASUVORK5CYII=',
  'base64'
)

function pngResponse(bytes: Buffer = PNG, headers: Record<string, string> = {}): Response {
  return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'image/png', ...headers } })
}

test('the page script is valid JavaScript', () => {
  assert.doesNotThrow(() => new Function(`return ${PAGE_IMAGE_SCRIPT}`))
})

test('parsePageImages keeps only plain http(s) pictures and drops tracking pixels', () => {
  const images = parsePageImages([
    { url: 'https://cdn.example.test/a/photo.jpg#frag', width: 800, height: 600, alt: ' A  photo ', source: 'img', variants: [] },
    { url: 'https://cdn.example.test/a/photo.jpg', width: 1, height: 1, source: 'img', variants: [] },
    { url: 'data:image/png;base64,AAAA', source: 'img' },
    { url: 'javascript:alert(1)', source: 'img' },
    { url: 'https://user:pw@cdn.example.test/secret.png', source: 'img' },
    { url: 'https://cdn.example.test/tracking/pixel.gif', source: 'img' },
    { url: 'https://cdn.example.test/b.png', source: 'css', variants: [{ url: 'ftp://x/y.png' }, { url: 'https://cdn.example.test/b@2x.png', density: 2 }] },
    'not an object',
    null
  ])
  assert.deepEqual(
    images.map((image) => image.url),
    ['https://cdn.example.test/a/photo.jpg', 'https://cdn.example.test/b.png']
  )
  assert.equal(images[0]?.alt, 'A photo')
  assert.equal(images[1]?.variants.length, 1)
  assert.deepEqual(parsePageImages('nope'), [])
})

test('imageBaseName prefers the file name and falls back to the description', () => {
  assert.equal(imageBaseName({ url: 'https://x.test/img/Summer%20Beach.jpg', alt: '' }, 0), 'Summer Beach')
  assert.equal(imageBaseName({ url: 'https://x.test/a/0123456789abcdef0123456789abcdef.jpg', alt: 'Red car' }, 3), 'Red car')
  assert.equal(imageBaseName({ url: 'https://x.test/', alt: '' }, 4), 'image-5')
})

test('the picture job travels in the URL fragment and reads back', () => {
  const source = withImageJob('https://cdn.example.test/p.jpg?x=1', { mode: 's640', referer: 'https://site.test/page#top' })
  const job = readImageJob(source)
  assert.deepEqual(job, { url: 'https://cdn.example.test/p.jpg?x=1', mode: 's640', referer: 'https://site.test/page' })
  assert.equal(readImageJob('https://cdn.example.test/video.mp4'), null)
  assert.equal(readImageJob('https://cdn.example.test/p.jpg#velo_image=evil'), null)
})

test('detectImageExtension recognises pictures and rejects web pages', () => {
  assert.equal(detectImageExtension(PNG), 'png')
  assert.equal(detectImageExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), 'jpg')
  assert.equal(detectImageExtension(Buffer.from('GIF89a......')), 'gif')
  assert.equal(detectImageExtension(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), 'svg')
  assert.equal(detectImageExtension(Buffer.from('<!doctype html><html></html>')), null)
  assert.equal(detectImageExtension(Buffer.from('')), null)
})

function makeService(responses: Record<string, () => Response>, ffmpeg = true): ImageService {
  let counter = 0
  return new ImageService({
    fetch: (async (input: Parameters<typeof fetch>[0]) => {
      const handler = responses[String(input)]
      if (handler === undefined) return new Response('missing', { status: 404 })
      return handler()
    }) as typeof fetch,
    ffmpegAvailable: () => ffmpeg,
    makePreview: () => ({ preview: 'data:image/png;base64,AAAA', width: 1600, height: 900 }),
    createId: () => `id-${(counter += 1)}`,
    now: () => 1000
  })
}

test('scan lists real pictures best-first with quality options and no addresses', async () => {
  const service = makeService({
    'https://cdn.example.test/hero.png': () => pngResponse(),
    'https://cdn.example.test/hero-2400.png': () => pngResponse(),
    'https://cdn.example.test/page.png': () => new Response('<html>blocked</html>', { status: 200, headers: { 'content-type': 'text/html' } })
  })
  const view = await service.scan('https://site.test/gallery', [
    {
      url: 'https://cdn.example.test/hero.png',
      width: 800,
      height: 450,
      source: 'img',
      variants: [{ url: 'https://cdn.example.test/hero-2400.png', width: 2400, height: null, density: null, full: false }]
    },
    { url: 'https://cdn.example.test/page.png', source: 'img' },
    { url: 'https://cdn.example.test/gone.png', source: 'img' }
  ])
  assert.equal(view.images.length, 1)
  const image = view.images[0]
  assert.ok(image)
  assert.equal(image.id, 'img-0')
  assert.equal(image.format, 'PNG')
  assert.equal(image.previewUrl, 'data:image/png;base64,AAAA')
  assert.equal(image.options[0]?.id, 'i-0')
  assert.match(image.options[0]?.label ?? '', /Best quality/)
  assert.match(image.options[0]?.label ?? '', /2400/)
  assert.deepEqual(
    image.options.map((option) => option.id),
    ['i-0', 'i-1', 'i-jpg', 'i-png', 'i-s1280', 'i-s640']
  )
  assert.equal(JSON.stringify(view).includes('cdn.example.test'), false)
})

test('convert and resize choices disappear without FFmpeg', async () => {
  const service = makeService({ 'https://cdn.example.test/a.png': () => pngResponse() }, false)
  const view = await service.scan('https://site.test/', [{ url: 'https://cdn.example.test/a.png', width: 500, height: 500, source: 'img' }])
  assert.deepEqual(view.images[0]?.options.map((option) => option.id), ['i-0'])
  await assert.rejects(async () => service.createRecords(view.scanId, [{ imageId: 'img-0', optionId: 'i-jpg' }]), /not available/)
})

test('createRecords builds queued picture records for the chosen quality', async () => {
  const service = makeService({ 'https://cdn.example.test/Summer.png': () => pngResponse() })
  const view = await service.scan('https://site.test/page', [{ url: 'https://cdn.example.test/Summer.png', width: 3000, height: 2000, source: 'img' }])
  const [record, ...rest] = service.createRecords(view.scanId, [
    { imageId: 'img-0', optionId: 'i-s1280' },
    { imageId: 'img-0', optionId: 'i-s1280' }
  ])
  assert.equal(rest.length, 0)
  assert.ok(record)
  assert.equal(record.status, 'queued')
  assert.equal(record.fileName, 'Summer.jpg')
  assert.equal(record.container, 'jpg')
  assert.equal(record.thumbnailUrl, 'data:image/png;base64,AAAA')
  const job = readImageJob(record.sourceUrl)
  assert.equal(job?.mode, 's1280')
  assert.equal(job?.url, 'https://cdn.example.test/Summer.png')
  assert.equal(job?.referer, 'https://site.test/page')
  assert.throws(() => service.createRecords('unknown-scan', [{ imageId: 'img-0', optionId: 'i-0' }]), /out of date/)
  assert.throws(() => service.createRecords(view.scanId, [{ imageId: 'img-9', optionId: 'i-0' }]), /no longer available/)
})

interface Harness {
  directory: string
  fileManager: DownloadFileManager
  context: DownloadExecutionContext
  progress: Array<Record<string, unknown>>
  cleanup: () => Promise<void>
}

async function harness(): Promise<Harness> {
  const directory = await mkdtemp(join(tmpdir(), 'velo-images-'))
  const progress: Array<Record<string, unknown>> = []
  const context: DownloadExecutionContext = {
    signal: new AbortController().signal,
    reportProgress: async (update) => {
      progress.push({ ...update })
    },
    flushProgress: async () => undefined
  }
  return { directory, fileManager: new DownloadFileManager(join(directory, 'files')), context, progress, cleanup: () => rm(directory, { recursive: true, force: true }) }
}

function baseRecord(sourceUrl: string, fileName: string): DownloadRecord {
  return {
    id: 'download-1',
    sourceUrl,
    fileName,
    filePath: null,
    partialPath: null,
    thumbnailUrl: null,
    resolution: null,
    container: 'jpg',
    totalBytes: null,
    receivedBytes: 0,
    etag: null,
    lastModified: null,
    acceptRanges: null,
    status: 'queued',
    errorMessage: null,
    createdAt: 1,
    updatedAt: 1,
    completedAt: null
  }
}

test('the executor passes other downloads on untouched', async () => {
  const h = await harness()
  try {
    let called = false
    const inner: DownloadExecutor = async () => {
      called = true
      return { filePath: 'x' }
    }
    await createImageExecutor(inner, { fileManager: h.fileManager, resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }) })(
      baseRecord('https://cdn.example.test/video.mp4', 'video.mp4'),
      h.context
    )
    assert.equal(called, true)
  } finally {
    await h.cleanup()
  }
})

test('the executor saves the original and corrects the extension to the real type', async () => {
  const h = await harness()
  try {
    const seen: Array<Record<string, string>> = []
    const execute = createImageExecutor(async () => ({ filePath: 'unused' }), {
      fileManager: h.fileManager,
      resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }),
      fetch: (async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        seen.push(init?.headers as Record<string, string>)
        return pngResponse()
      }) as typeof fetch
    })
    // The name says .jpg but the server sends a PNG.
    const record = baseRecord(withImageJob('https://cdn.example.test/p.jpg', { mode: 'orig', referer: 'https://site.test/gallery' }), 'p.jpg')
    const result = await execute(record, h.context)
    assert.ok(result.filePath.endsWith('p.png'))
    assert.deepEqual(await readFile(result.filePath), PNG)
    assert.equal(seen[0]?.Referer, 'https://site.test/gallery')
    assert.equal(h.progress.some((update) => update.container === 'png'), true)
    // No leftover .part files.
    assert.deepEqual((await readdir(join(h.directory, 'files'))).filter((name) => name.endsWith('.part')), [])
  } finally {
    await h.cleanup()
  }
})

test('the executor refuses a web page sent instead of a picture and cleans up', async () => {
  const h = await harness()
  try {
    const execute = createImageExecutor(async () => ({ filePath: 'unused' }), {
      fileManager: h.fileManager,
      resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }),
      fetch: (async () => new Response('<html>please log in</html>', { status: 200, headers: { 'content-type': 'text/html' } })) as typeof fetch
    })
    await assert.rejects(
      execute(baseRecord(withImageJob('https://cdn.example.test/p.jpg', { mode: 'orig', referer: null }), 'p.jpg'), h.context),
      /did not send a picture/
    )
    assert.deepEqual(await readdir(join(h.directory, 'files')), [])
  } finally {
    await h.cleanup()
  }
})

test('conversion arguments never enlarge and resize by width', () => {
  const args = buildImageConvertArguments({ source: 'in', output: 'out.jpg', mode: 's640' })
  assert.ok(args.join(' ').includes("scale='min(640,iw)':-2"))
  assert.equal(args.at(-1), 'out.jpg')
})

test('the executor converts with FFmpeg when it is available and keeps the original when it is not', async (t) => {
  const { spawnSync } = await import('node:child_process')
  const probe = spawnSync('ffmpeg', ['-version'])
  const h = await harness()
  try {
    const noFfmpeg = createImageExecutor(async () => ({ filePath: 'unused' }), {
      fileManager: h.fileManager,
      resolve: () => ({ ytDlpPath: null, ffmpegPath: null, jsRuntime: null }),
      fetch: (async () => pngResponse()) as typeof fetch
    })
    const kept = await noFfmpeg(baseRecord(withImageJob('https://cdn.example.test/a.png', { mode: 'jpg', referer: null }), 'a.jpg'), h.context)
    assert.ok(kept.filePath.endsWith('a.png'))
    assert.match(kept.warning ?? '', /FFmpeg is not installed/)

    if (probe.status !== 0) {
      t.skip('ffmpeg is not installed here')
      return
    }
    const withFfmpeg = createImageExecutor(async () => ({ filePath: 'unused' }), {
      fileManager: h.fileManager,
      resolve: () => ({ ytDlpPath: null, ffmpegPath: 'ffmpeg', jsRuntime: null }),
      fetch: (async () => pngResponse()) as typeof fetch
    })
    const converted = await withFfmpeg(baseRecord(withImageJob('https://cdn.example.test/b.png', { mode: 'jpg', referer: null }), 'b.jpg'), h.context)
    assert.ok(converted.filePath.endsWith('b.jpg'))
    assert.equal(detectImageExtension(await readFile(converted.filePath)), 'jpg')
    assert.equal(converted.warning ?? null, null)
  } finally {
    await h.cleanup()
  }
})
