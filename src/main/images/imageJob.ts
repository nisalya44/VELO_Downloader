/**
 * How a picture download travels through the download queue.
 * Like captions and thumbnails, the settings are kept in the source URL's fragment,
 * which is never sent to a server.
 */

export type ImageMode = 'orig' | 'jpg' | 'png' | 's1280' | 's640'

export interface ImageJob {
  /** The picture address itself, without any VELO settings. */
  url: string
  mode: ImageMode
  /** The page the picture was found on; sent as the Referer so protected pictures still load. */
  referer: string | null
}

const MODE_PARAM = 'velo_image'
const REFERER_PARAM = 'velo_ref'
const MODES: readonly ImageMode[] = ['orig', 'jpg', 'png', 's1280', 's640']

function httpUrl(value: string): URL | null {
  if (value.length > 4096) return null
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

export function withImageJob(url: string, job: { mode: ImageMode; referer: string | null }): string {
  const target = new URL(url)
  const params = new URLSearchParams()
  params.set(MODE_PARAM, job.mode)
  if (job.referer !== null) {
    const referer = httpUrl(job.referer)
    if (referer !== null) {
      referer.hash = ''
      params.set(REFERER_PARAM, referer.href)
    }
  }
  target.hash = params.toString()
  return target.href
}

/** Returns the picture job a source URL carries, or null for any other download. */
export function readImageJob(sourceUrl: string): ImageJob | null {
  let parsed: URL
  try {
    parsed = new URL(sourceUrl)
  } catch {
    return null
  }
  const params = new URLSearchParams(parsed.hash.replace(/^#/, ''))
  const mode = params.get(MODE_PARAM)
  if (mode === null || !MODES.includes(mode as ImageMode)) return null
  const referer = params.get(REFERER_PARAM)
  parsed.hash = ''
  return {
    url: parsed.href,
    mode: mode as ImageMode,
    referer: referer !== null && httpUrl(referer) !== null ? referer : null
  }
}

export type ImageExtension = 'jpg' | 'png' | 'gif' | 'webp' | 'bmp' | 'ico' | 'avif' | 'svg'

/** Recognises a picture from its first bytes. Anything else (a web page, an error) is null. */
export function detectImageExtension(bytes: Uint8Array): ImageExtension | null {
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  const head = Buffer.from(bytes.subarray(0, 16)).toString('latin1')
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'gif'
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'webp'
  if (head.slice(4, 8) === 'ftyp' && (head.slice(8, 12) === 'avif' || head.slice(8, 12) === 'avis')) return 'avif'
  if (head.startsWith('BM') && bytes.length > 30) return 'bmp'
  if (bytes.length >= 6 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return 'ico'
  const text = Buffer.from(bytes.subarray(0, 1024)).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase()
  if ((text.startsWith('<?xml') || text.startsWith('<svg') || text.startsWith('<!--') || text.startsWith('<!doctype svg')) && text.includes('<svg')) {
    return 'svg'
  }
  return null
}

const MIME_EXTENSIONS: Record<string, ImageExtension> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/avif': 'avif',
  'image/svg+xml': 'svg'
}

export function extensionFromContentType(contentType: string | null): ImageExtension | null {
  if (contentType === null) return null
  return MIME_EXTENSIONS[contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''] ?? null
}

export function extensionFromUrl(url: string): ImageExtension | null {
  try {
    const match = /\.([A-Za-z0-9]+)$/.exec(new URL(url).pathname)
    const extension = match?.[1]?.toLowerCase()
    if (extension === undefined) return null
    if (extension === 'jpeg' || extension === 'jpe' || extension === 'jfif') return 'jpg'
    return (['jpg', 'png', 'gif', 'webp', 'bmp', 'ico', 'avif', 'svg'] as const).find((entry) => entry === extension) ?? null
  } catch {
    return null
  }
}

export function mimeFor(extension: ImageExtension): string {
  return extension === 'jpg' ? 'image/jpeg' : extension === 'svg' ? 'image/svg+xml' : extension === 'ico' ? 'image/x-icon' : `image/${extension}`
}
