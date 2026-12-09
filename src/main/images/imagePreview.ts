import { detectImageExtension, mimeFor } from './imageJob.ts'

export interface ImagePreviewResult {
  preview: string | null
  width: number | null
  height: number | null
}

/** The few NativeImage members used here, so tests need no Electron. */
export interface PreviewImage {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  resize(options: { width: number; quality?: 'good' | 'better' | 'best' }): PreviewImage
  toPNG(): Buffer
  toJPEG(quality: number): Buffer
}

export interface PreviewImageFactory {
  createFromBuffer(buffer: Buffer): PreviewImage
}

const PREVIEW_EDGE = 200
const MAX_PREVIEW_BYTES = 90 * 1024

/**
 * Builds the small picture shown in the list. PNG and JPEG are decoded and shrunk (which also
 * gives the real size). Other formats are used as they are when they are already small.
 */
export function createImagePreviewMaker(factory: PreviewImageFactory): (bytes: Uint8Array) => ImagePreviewResult {
  return (bytes) => {
    const extension = detectImageExtension(bytes)
    if (extension === null) return { preview: null, width: null, height: null }
    let width: number | null = null
    let height: number | null = null
    try {
      const image = factory.createFromBuffer(Buffer.from(bytes))
      if (!image.isEmpty()) {
        const size = image.getSize()
        width = size.width > 0 ? size.width : null
        height = size.height > 0 ? size.height : null
        const longest = Math.max(size.width, size.height)
        const small = longest > PREVIEW_EDGE ? image.resize({ width: Math.max(1, Math.round((size.width * PREVIEW_EDGE) / longest)), quality: 'good' }) : image
        const encoded = extension === 'png' ? small.toPNG() : small.toJPEG(75)
        if (encoded.length > 0 && encoded.length <= MAX_PREVIEW_BYTES) {
          return { preview: `data:${extension === 'png' ? 'image/png' : 'image/jpeg'};base64,${encoded.toString('base64')}`, width, height }
        }
        const jpeg = small.toJPEG(60)
        if (jpeg.length > 0 && jpeg.length <= MAX_PREVIEW_BYTES) {
          return { preview: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width, height }
        }
      }
    } catch {
      // Not decodable here (WebP, AVIF, SVG, animated GIF): fall through to the raw fallback.
    }
    if (bytes.length <= MAX_PREVIEW_BYTES) {
      return { preview: `data:${mimeFor(extension)};base64,${Buffer.from(bytes).toString('base64')}`, width, height }
    }
    return { preview: null, width, height }
  }
}
