/**
 * Thumbnails: the sizes a video offers, and how the choice travels with a download.
 * Like captions, the choice is kept in the source URL's fragment, which is never sent to a server.
 */

export interface ThumbnailOption {
  url: string
  width: number | null
  height: number | null
  /** Lower-case file extension: jpg, png or webp. */
  format: 'jpg' | 'png' | 'webp'
}

const COVER_PARAM = 'velo_cover'
const THUMB_ONLY_PARAM = 'velo_thumb_only'
const NO_COVER_PARAM = 'velo_no_cover'
const MAX_OPTIONS = 8
export const MAX_THUMBNAIL_FILE_BYTES = 20 * 1024 * 1024

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function httpUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 4096) return null
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

function dimension(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 20000 ? Math.round(value) : null
}

function formatOf(url: URL): ThumbnailOption['format'] | null {
  const extension = /\.([A-Za-z0-9]+)$/.exec(url.pathname)?.[1]?.toLowerCase()
  if (extension === 'jpg' || extension === 'jpeg') return 'jpg'
  if (extension === 'png' || extension === 'webp') return extension
  return null
}

/** Every distinct thumbnail the site lists, largest first. */
export function thumbnailOptions(raw: Record<string, unknown>): ThumbnailOption[] {
  const found: ThumbnailOption[] = []
  const add = (value: unknown, width: unknown, height: unknown, fallbackFormat: ThumbnailOption['format'] | null): void => {
    const url = httpUrl(value)
    if (url === null || NOT_COVERS.test(url.pathname)) return
    // An address with no file extension at all is allowed (its real type is checked from the bytes later);
    // one that names another kind of file, such as a web page, is not a picture.
    const hasExtension = /\.[A-Za-z0-9]+$/.test(url.pathname)
    const format = formatOf(url) ?? (hasExtension ? null : fallbackFormat)
    if (format === null) return
    found.push({ url: url.href, width: dimension(width), height: dimension(height), format })
  }
  if (Array.isArray(raw.thumbnails)) {
    for (const entry of raw.thumbnails) {
      const item = record(entry)
      // Many sites (YouTube Music, for one) serve pictures from addresses with no file extension. The real
      // type is checked from the downloaded bytes later, so JPEG is only a label here.
      if (item !== null) add(item.url, item.width, item.height, 'jpg')
    }
  }
  add(raw.thumbnail, null, null, 'jpg')

  const seen = new Set<string>()
  const distinct = found.filter((option) => {
    const key = option.width !== null && option.height !== null ? `${option.width}x${option.height}.${option.format}` : option.url
    if (seen.has(key) || seen.has(option.url)) return false
    seen.add(key)
    seen.add(option.url)
    return true
  })
  const pixels = (option: ThumbnailOption): number => (option.width ?? 0) * (option.height ?? 0)
  // Sizes without a stated width are listed last: they are usually the site's "default" picture.
  return distinct.sort((a, b) => pixels(b) - pixels(a)).slice(0, MAX_OPTIONS)
}

/** Pictures that are only a seek-bar sprite or a storyboard strip, not a cover. */
const NOT_COVERS = /storyboard|sprite|\/sb\//i

export function thumbnailLabel(option: ThumbnailOption): string {
  const size = option.width !== null && option.height !== null ? `${option.width}x${option.height}` : 'Original size'
  return `${size} (${option.format.toUpperCase()})`
}

/** The picture to put inside a finished file: big, but in a format every player understands. */
export function bestCover(options: readonly ThumbnailOption[]): ThumbnailOption | null {
  const usable = options.filter((option) => option.width === null || option.width <= 1920)
  return usable.find((option) => option.format !== 'webp') ?? usable[0] ?? options[0] ?? null
}

function withParam(sourceUrl: string, key: string, value: string): string {
  const url = new URL(sourceUrl)
  const params = new URLSearchParams(url.hash.replace(/^#/, ''))
  params.set(key, value)
  url.hash = params.toString()
  return url.toString()
}

function readParam(sourceUrl: string, key: string): string | null {
  try {
    const value = new URLSearchParams(new URL(sourceUrl).hash.replace(/^#/, '')).get(key)
    return value !== null && httpUrl(value) !== null ? value : null
  } catch {
    return null
  }
}

export const withCover = (sourceUrl: string, option: ThumbnailOption | null): string =>
  option === null ? sourceUrl : withParam(sourceUrl, COVER_PARAM, option.url)
export const readCover = (sourceUrl: string): string | null => readParam(sourceUrl, COVER_PARAM)
export const withThumbnailOnly = (sourceUrl: string, option: ThumbnailOption): string =>
  withParam(sourceUrl, THUMB_ONLY_PARAM, option.url)
export const readThumbnailOnly = (sourceUrl: string): string | null => readParam(sourceUrl, THUMB_ONLY_PARAM)

/**
 * Marks a download whose finished file must be left exactly as downloaded: no cover picture is
 * merged into it, and none is looked up later either. (The list thumbnail on the card is separate.)
 */
export function withoutCover(sourceUrl: string): string {
  try {
    return withParam(sourceUrl, NO_COVER_PARAM, '1')
  } catch {
    return sourceUrl
  }
}

export function isCoverDisabled(sourceUrl: string): boolean {
  try {
    return new URLSearchParams(new URL(sourceUrl).hash.replace(/^#/, '')).get(NO_COVER_PARAM) === '1'
  } catch {
    return false
  }
}

export function imageFormatOf(bytes: Uint8Array): 'jpg' | 'png' | 'webp' | null {
  if (bytes.length > 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  const head = Buffer.from(bytes.subarray(0, 12)).toString('latin1')
  return head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP' ? 'webp' : null
}
