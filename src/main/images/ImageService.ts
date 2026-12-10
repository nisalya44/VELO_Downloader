import { randomUUID } from 'node:crypto'
import type { ImageItemView, ImageQualityOption, ImageScanView } from '@shared/images'
import { sanitizeDownloadFileName } from '../downloads/DownloadFileManager.ts'
import type { DownloadRecord } from '../downloads/DownloadTypes.ts'
import type { ImagePreviewResult } from './imagePreview.ts'
import {
  detectImageExtension,
  extensionFromContentType,
  extensionFromUrl,
  withImageJob,
  type ImageExtension,
  type ImageMode
} from './imageJob.ts'
import { imageBaseName, parsePageImages, type PageImage } from './pageImages.ts'

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

/** Request headers that look like the page itself asking for the picture. */
export function imageRequestHeaders(referer: string | null): Record<string, string> {
  return {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
    ...(referer === null ? {} : { Referer: referer })
  }
}

export interface ImageServiceOptions {
  fetch: typeof fetch
  /** True when FFmpeg is installed, which unlocks the convert and resize choices. */
  ffmpegAvailable: () => boolean
  makePreview: (bytes: Uint8Array) => ImagePreviewResult
  createId?: () => string
  now?: () => number
  /** How many pictures are listed. */
  maxImages?: number
  /** How many pictures are checked at the same time. */
  concurrency?: number
  /** Time allowed to check one picture. */
  probeTimeoutMs?: number
}

interface SizedVariant {
  url: string
  width: number | null
  height: number | null
  /** Shown when the page only gave a pixel density ("2x"). */
  density: number | null
  sizeBytes: number | null
  extension: ImageExtension | null
}

interface ScannedImage {
  id: string
  name: string
  variants: SizedVariant[]
  preview: string | null
  isAd?: boolean
}

interface Scan {
  id: string
  pageUrl: string
  /** Names the folder when several pictures are saved together. */
  title: string
  createdAt: number
  images: Map<string, ScannedImage>
}

const MAX_PREVIEW_READ_BYTES = 4 * 1024 * 1024
const MAX_KEPT_SCANS = 8
const SCAN_LIFETIME_MS = 30 * 60 * 1000
const MIN_DISPLAY_EDGE = 48

const MODE_BY_OPTION: Record<string, ImageMode> = {
  'i-jpg': 'jpg',
  'i-png': 'png',
  'i-s1280': 's1280',
  'i-s640': 's640'
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function sortKey(variant: SizedVariant, baseWidth: number | null): number {
  if (variant.width !== null) return variant.width
  if (variant.density !== null) return (baseWidth ?? 1000) * variant.density
  return -1
}

/**
 * Lists the pictures of a page and turns the person's choices into download records.
 * Picture addresses never leave the main process: the renderer gets IDs and descriptions.
 */
export class ImageService {
  private readonly options: ImageServiceOptions
  private readonly scans = new Map<string, Scan>()

  constructor(options: ImageServiceOptions) {
    this.options = options
  }

  async scan(pageUrl: string, raw: unknown, signal?: AbortSignal, pageTitle?: string | null): Promise<ImageScanView> {
    const maxImages = this.options.maxImages ?? 80
    // Real pictures take the list's places first; ads fill what is left.
    const parsed = parsePageImages(raw, undefined, pageUrl).sort((a, b) => Number(a.isAd === true) - Number(b.isAd === true))
    const truncated = parsed.length > maxImages
    const candidates = parsed.slice(0, maxImages)

    const probed: Array<ScannedImage | null> = new Array(candidates.length).fill(null)
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < candidates.length) {
        if (signal?.aborted) return
        const index = next
        next += 1
        const candidate = candidates[index] as PageImage
        probed[index] = await this.probe(candidate, index, pageUrl, signal)
      }
    }
    await Promise.all(Array.from({ length: Math.min(this.options.concurrency ?? 6, candidates.length) }, () => worker()))

    const found = probed.filter((entry): entry is ScannedImage => entry !== null)
    // Biggest picture first; pictures whose size is unknown keep their page order after those.
    const area = (entry: ScannedImage): number => {
      const main = entry.variants[0]
      return main !== undefined && main.width !== null && main.height !== null ? main.width * main.height : -1
    }
    const ordered = found
      .map((entry, position) => ({ entry, position }))
      .sort((a, b) => Number(a.entry.isAd === true) - Number(b.entry.isAd === true) || area(b.entry) - area(a.entry) || a.position - b.position)
      .map(({ entry }, position) => ({ ...entry, id: `img-${position}` }))

    const id = (this.options.createId ?? randomUUID)()
    const scan: Scan = {
      id,
      pageUrl,
      title: pageTitle?.trim() || `${new URL(pageUrl).hostname} images`,
      createdAt: (this.options.now ?? Date.now)(),
      images: new Map(ordered.map((entry) => [entry.id, entry]))
    }
    this.remember(scan)

    return {
      scanId: id,
      images: ordered.map((entry) => this.toView(entry)),
      truncated
    }
  }

  createRecords(scanId: string, picks: ReadonlyArray<{ imageId: string; optionId: string }>): DownloadRecord[] {
    this.expire()
    const scan = this.scans.get(scanId)
    if (scan === undefined) throw new Error('This picture list is out of date. Scan the page again.')
    const now = (this.options.now ?? Date.now)()
    const records: DownloadRecord[] = []
    const seen = new Set<string>()

    for (const pick of picks) {
      const key = `${pick.imageId}|${pick.optionId}`
      if (seen.has(key)) continue
      seen.add(key)
      const image = scan.images.get(pick.imageId)
      if (image === undefined) throw new Error('A picture in this request is no longer available. Scan the page again.')
      const choice = this.resolveChoice(image, pick.optionId)
      if (choice === null) throw new Error('This picture quality is not available. Scan the page again.')

      const id = (this.options.createId ?? randomUUID)()
      const base = sanitizeDownloadFileName(image.name).replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'image'
      records.push({
        id,
        sourceUrl: withImageJob(choice.variant.url, { mode: choice.mode, referer: scan.pageUrl }),
        fileName: sanitizeDownloadFileName(`${base}.${choice.extension}`),
        filePath: null,
        partialPath: null,
        thumbnailUrl: image.preview,
        resolution: choice.variant.width !== null && choice.variant.height !== null ? `${choice.variant.width}x${choice.variant.height}` : null,
        container: choice.extension,
        totalBytes: choice.mode === 'orig' ? choice.variant.sizeBytes : null,
        receivedBytes: 0,
        etag: null,
        lastModified: null,
        acceptRanges: null,
        status: 'queued',
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
        completedAt: null
      })
    }
    if (records.length > 1) return records.map((record) => ({ ...record, folder: scan.title }))
    return records
  }

  private remember(scan: Scan): void {
    this.expire()
    this.scans.set(scan.id, scan)
    while (this.scans.size > MAX_KEPT_SCANS) {
      const oldest = this.scans.keys().next().value
      if (oldest === undefined) break
      this.scans.delete(oldest)
    }
  }

  private expire(): void {
    const limit = (this.options.now ?? Date.now)() - SCAN_LIFETIME_MS
    for (const [id, scan] of this.scans) {
      if (scan.createdAt < limit) this.scans.delete(id)
    }
  }

  /**
   * Checks one picture: is it really a picture, how big, and what does it look like?
   * Returns null for pictures that are gone or turn out not to be pictures.
   */
  private async probe(candidate: PageImage, position: number, pageUrl: string, outer?: AbortSignal): Promise<ScannedImage | null> {
    const timeout = AbortSignal.timeout(this.options.probeTimeoutMs ?? 12_000)
    const signal = outer === undefined ? timeout : AbortSignal.any([outer, timeout])
    let sizeBytes: number | null = null
    let extension: ImageExtension | null = extensionFromUrl(candidate.url)
    let preview: ImagePreviewResult = { preview: null, width: null, height: null }

    try {
      const response = await this.options.fetch(candidate.url, { signal, headers: imageRequestHeaders(pageUrl) })
      if (response.status === 404 || response.status === 410) {
        await response.body?.cancel().catch(() => undefined)
        return null
      }
      if (response.ok) {
        const contentType = response.headers.get('content-type')
        const typeName = contentType?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
        if (typeName.startsWith('text/') || typeName === 'application/json' || typeName === 'application/xhtml+xml') {
          await response.body?.cancel().catch(() => undefined)
          return null
        }
        extension = extensionFromContentType(contentType) ?? extension
        const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10)
        sizeBytes = Number.isFinite(declared) && declared > 0 ? declared : null

        const chunks: Buffer[] = []
        let total = 0
        let complete = true
        if (response.body !== null) {
          const reader = response.body.getReader()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            chunks.push(Buffer.from(value))
            total += value.byteLength
            if (total > MAX_PREVIEW_READ_BYTES) {
              complete = false
              await reader.cancel().catch(() => undefined)
              break
            }
          }
        }
        if (complete) {
          const bytes = Buffer.concat(chunks)
          const detected = detectImageExtension(bytes)
          // A "200 OK" web page or an error text is not a picture.
          if (detected === null) return null
          extension = detected
          sizeBytes = bytes.length
          preview = this.options.makePreview(bytes)
        }
      }
    } catch {
      // Slow or unreachable: it stays listed without a preview and the download will say what is wrong.
      if (outer?.aborted) return null
    }

    const width = candidate.width ?? preview.width
    const height = candidate.height ?? preview.height
    // Icons and tracking pixels the page script could not size.
    if (width !== null && height !== null && width < MIN_DISPLAY_EDGE && height < MIN_DISPLAY_EDGE) return null

    const main: SizedVariant = { url: candidate.url, width, height, density: null, sizeBytes, extension }
    const variants: SizedVariant[] = [main]
    for (const variant of candidate.variants) {
      if (variants.some((existing) => existing.url === variant.url)) continue
      variants.push({
        url: variant.url,
        width: variant.width,
        height: variant.height,
        density: variant.density,
        sizeBytes: null,
        extension: extensionFromUrl(variant.url) ?? extension
      })
    }
    // A page that links a thumbnail to its full-size picture is offering the better quality: rank it first.
    const fullLinks = new Set(candidate.variants.filter((variant) => variant.full).map((variant) => variant.url))
    const ordered = variants
      .map((variant, index) => ({ variant, index }))
      .sort((a, b) => {
        const keyA = sortKey(a.variant, width) + (fullLinks.has(a.variant.url) ? 1_000_000 : 0)
        const keyB = sortKey(b.variant, width) + (fullLinks.has(b.variant.url) ? 1_000_000 : 0)
        return keyB - keyA || a.index - b.index
      })
      .map(({ variant }) => variant)

    return {
      id: `img-${position}`,
      name: imageBaseName(candidate, position),
      variants: ordered,
      preview: preview.preview,
      ...(candidate.isAd ? { isAd: true } : {})
    }
  }

  private resolveChoice(
    image: ScannedImage,
    optionId: string
  ): { variant: SizedVariant; mode: ImageMode; extension: ImageExtension } | null {
    const best = image.variants[0]
    if (best === undefined) return null
    const variantMatch = /^i-(\d{1,2})$/.exec(optionId)
    if (variantMatch !== null) {
      const variant = image.variants[Number(variantMatch[1])]
      if (variant === undefined) return null
      return { variant, mode: 'orig', extension: variant.extension ?? best.extension ?? 'jpg' }
    }
    const mode = MODE_BY_OPTION[optionId]
    if (mode === undefined || !this.options.ffmpegAvailable()) return null
    return { variant: best, mode, extension: mode === 'png' ? 'png' : 'jpg' }
  }

  private toView(image: ScannedImage): ImageItemView {
    const best = image.variants[0] as SizedVariant
    const options: ImageQualityOption[] = []
    image.variants.forEach((variant, index) => {
      const dimensions =
        variant.width !== null && variant.height !== null
          ? `${variant.width} × ${variant.height}`
          : variant.width !== null
            ? `${variant.width} px wide`
            : variant.density !== null
              ? `${variant.density}x version`
              : 'Original size'
      const detail = [variant.extension?.toUpperCase() ?? null, variant.sizeBytes !== null ? formatBytes(variant.sizeBytes) : null]
        .filter((part): part is string => part !== null)
        .join(' · ')
      options.push({
        id: `i-${index}`,
        label: index === 0 ? `Best quality · ${dimensions}` : dimensions,
        detail: detail === '' ? null : detail
      })
    })
    if (this.options.ffmpegAvailable()) {
      options.push({ id: 'i-jpg', label: 'Convert to JPG', detail: 'Full size' })
      options.push({ id: 'i-png', label: 'Convert to PNG', detail: 'Full size' })
      if (best.width === null || best.width > 1280) options.push({ id: 'i-s1280', label: 'JPG, 1280 px wide', detail: 'Smaller file' })
      if (best.width === null || best.width > 640) options.push({ id: 'i-s640', label: 'JPG, 640 px wide', detail: 'Smallest file' })
    }
    return {
      id: image.id,
      name: image.name,
      width: best.width,
      height: best.height,
      format: best.extension?.toUpperCase() ?? null,
      sizeBytes: best.sizeBytes,
      previewUrl: image.preview,
      options,
      ...(image.isAd ? { isAd: true } : {})
    }
  }
}
