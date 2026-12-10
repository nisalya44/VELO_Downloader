/**
 * Finds the pictures of an open page.
 *
 * The script runs only in Electron's isolated JavaScript world: it reads the document and
 * changes nothing. Its result is untrusted input and is validated by parsePageImages().
 */

import { AD_CONTEXT_SCRIPT, isAdUrl, isBannerAd } from '../detection/adDetection.ts'

export const PAGE_IMAGES_ISOLATED_WORLD_ID = 101
export const MAX_PAGE_IMAGES = 300

export const PAGE_IMAGE_SCRIPT = String.raw`
(() => {
  const MAX_ITEMS = 300
  const MAX_URL = 4096
  const MAX_ELEMENTS = 4000
  const items = new Map()

  const absolute = (value) => {
    try {
      if (typeof value !== 'string') return ''
      const text = value.trim()
      if (text === '') return ''
      const url = new URL(text, document.baseURI)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
      url.hash = ''
      return url.href.length > MAX_URL ? '' : url.href
    } catch {
      return ''
    }
  }
  const size = (value) => (typeof value === 'number' && isFinite(value) && value > 0 && value < 100000 ? Math.round(value) : null)

  const parseSrcset = (value) => {
    const found = []
    if (typeof value !== 'string' || value.trim() === '') return found
    for (const part of value.split(/,\s+|,(?=https?:\/\/)/)) {
      const pieces = part.trim().split(/\s+/)
      const url = absolute(pieces[0])
      if (url === '') continue
      const descriptor = pieces[1] || ''
      const amount = parseFloat(descriptor)
      found.push({
        url,
        width: descriptor.endsWith('w') ? size(amount) : null,
        height: null,
        density: descriptor.endsWith('x') && isFinite(amount) && amount > 0 ? amount : null
      })
    }
    return found
  }

${AD_CONTEXT_SCRIPT}
  const add = (url, width, height, alt, source, variants, ad, link) => {
    if (url === '') return
    let item = items.get(url)
    if (!item) {
      if (items.size >= MAX_ITEMS) return
      item = { url, width: size(width), height: size(height), alt: typeof alt === 'string' ? alt.slice(0, 200) : '', source, variants: [] }
      items.set(url, item)
    } else {
      if (item.width === null) item.width = size(width)
      if (item.height === null) item.height = size(height)
      if (item.alt === '' && typeof alt === 'string') item.alt = alt.slice(0, 200)
    }
    if (ad) item.ad = true
    if (link && !item.link) item.link = link
    for (const variant of variants || []) {
      if (variant.url === url || item.variants.length >= 12) continue
      if (item.variants.some((existing) => existing.url === variant.url)) continue
      item.variants.push(variant)
    }
  }

  const IMAGE_LINK = /\.(?:jpe?g|png|webp|gif|avif|bmp|svg)(?:$|[?#])/i
  const PLACEHOLDER = /^data:/i

  for (const image of Array.from(document.images)) {
    const naturalWidth = image.naturalWidth || 0
    const naturalHeight = image.naturalHeight || 0
    // Tracking pixels and tiny icons are not pictures a person wants.
    if (naturalWidth > 0 && naturalHeight > 0 && naturalWidth < 48 && naturalHeight < 48) continue
    let current = image.currentSrc || image.src || ''
    if (current === '' || PLACEHOLDER.test(current)) {
      current = image.getAttribute('data-src') || image.getAttribute('data-original') || image.getAttribute('data-lazy-src') || image.getAttribute('data-lazy') || ''
    }
    const url = absolute(current)
    const variants = parseSrcset(image.getAttribute('srcset') || image.getAttribute('data-srcset') || '')
    const picture = image.closest('picture')
    if (picture) {
      for (const source of Array.from(picture.querySelectorAll('source'))) {
        variants.push(...parseSrcset(source.getAttribute('srcset') || source.getAttribute('data-srcset') || ''))
      }
    }
    const link = image.closest('a[href]')
    if (link && IMAGE_LINK.test(link.getAttribute('href') || '')) {
      const target = absolute(link.getAttribute('href'))
      if (target !== '') variants.push({ url: target, width: null, height: null, density: null, full: true })
    }
    const href = link ? absolute(link.getAttribute('href')) : ''
    add(url, naturalWidth, naturalHeight, image.alt || image.title || '', 'img', variants, inAdBox(image), href)
  }

  for (const video of Array.from(document.querySelectorAll('video[poster]'))) {
    add(absolute(video.getAttribute('poster')), video.videoWidth, video.videoHeight, video.title || '', 'poster', [], inAdBox(video), '')
  }

  for (const meta of Array.from(document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"], meta[property="og:image:url"]'))) {
    add(absolute(meta.getAttribute('content')), null, null, '', 'meta', [])
  }
  for (const link of Array.from(document.querySelectorAll('link[rel="image_src"]'))) {
    add(absolute(link.getAttribute('href')), null, null, '', 'meta', [])
  }

  const elements = document.querySelectorAll('body *')
  const limit = Math.min(elements.length, MAX_ELEMENTS)
  for (let index = 0; index < limit && items.size < MAX_ITEMS; index++) {
    const element = elements[index]
    let background = ''
    try {
      background = getComputedStyle(element).backgroundImage
    } catch {
      continue
    }
    if (!background || background === 'none' || background.indexOf('url(') < 0) continue
    const rect = element.getBoundingClientRect()
    if (rect.width < 48 && rect.height < 48) continue
    const pattern = /url\((['"]?)(.*?)\1\)/g
    let match
    while ((match = pattern.exec(background)) !== null) {
      add(absolute(match[2]), null, null, '', 'css', [], inAdBox(element), '')
    }
  }

  return Array.from(items.values())
})()
`

export interface PageImageVariant {
  url: string
  width: number | null
  height: number | null
  /** Pixel density from an "2x" style srcset entry, or null. */
  density: number | null
  /** True for the full-size picture a thumbnail links to. */
  full: boolean
}

export interface PageImage {
  url: string
  width: number | null
  height: number | null
  alt: string
  source: 'img' | 'poster' | 'meta' | 'css'
  variants: PageImageVariant[]
  isAd?: boolean
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** Accepts only a plain http(s) address without credentials; nothing else is ever fetched. */
export function safeImageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.hostname === '' || url.username !== '' || url.password !== '') return null
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

function dimension(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 100_000 ? Math.round(value) : null
}

/** Pictures that are clearly tracking beacons rather than content. */
const TRACKING = /(?:^|[/._-])(?:pixel|beacon|tracking|spacer|blank|1x1)(?:[/._-]|$)/i

/** Validates the page script's answer. Bad entries are dropped, never trusted. */
export function parsePageImages(raw: unknown, limit = MAX_PAGE_IMAGES, pageUrl = ''): PageImage[] {
  if (!Array.isArray(raw)) return []
  const images: PageImage[] = []
  const seen = new Set<string>()
  for (const entry of raw.slice(0, MAX_PAGE_IMAGES)) {
    const item = record(entry)
    if (item === null) continue
    const url = safeImageUrl(item.url)
    if (url === null || seen.has(url)) continue
    let pathname = ''
    try {
      pathname = new URL(url).pathname
    } catch {
      continue
    }
    if (TRACKING.test(pathname)) continue
    seen.add(url)

    const variants: PageImageVariant[] = []
    if (Array.isArray(item.variants)) {
      for (const candidate of item.variants.slice(0, 12)) {
        const variant = record(candidate)
        if (variant === null) continue
        const variantUrl = safeImageUrl(variant.url)
        if (variantUrl === null || variantUrl === url || variants.some((existing) => existing.url === variantUrl)) continue
        const density = typeof variant.density === 'number' && Number.isFinite(variant.density) && variant.density > 0 && variant.density <= 10 ? variant.density : null
        variants.push({
          url: variantUrl,
          width: dimension(variant.width),
          height: dimension(variant.height),
          density,
          full: variant.full === true
        })
      }
    }
    const source = item.source === 'poster' || item.source === 'meta' || item.source === 'css' ? item.source : 'img'
    const link = safeImageUrl(item.link)
    const isAd =
      item.ad === true ||
      isAdUrl(url) ||
      (link !== null && isAdUrl(link)) ||
      isBannerAd(dimension(item.width), dimension(item.height), link, pageUrl)
    images.push({
      ...(isAd ? { isAd: true } : {}),
      url,
      width: dimension(item.width),
      height: dimension(item.height),
      alt: typeof item.alt === 'string' ? item.alt.replace(/\s+/g, ' ').trim().slice(0, 200) : '',
      source,
      variants
    })
    if (images.length >= limit) break
  }
  return images
}

/** A readable file name (without extension) for a picture. */
export function imageBaseName(image: Pick<PageImage, 'url' | 'alt'>, position: number): string {
  let leaf = ''
  try {
    const raw = new URL(image.url).pathname.split('/').filter((part) => part !== '').pop() ?? ''
    try {
      leaf = decodeURIComponent(raw)
    } catch {
      leaf = raw
    }
  } catch {
    leaf = ''
  }
  leaf = leaf.replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/[\s_]+/g, ' ').trim()
  // Long random strings (hashes, ids) say nothing; the picture's own description is better.
  const meaningless = leaf === '' || leaf.length > 60 || /^[0-9a-f-]{16,}$/i.test(leaf) || /^\d+$/.test(leaf)
  if (meaningless) {
    const fromAlt = image.alt.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
    if (fromAlt !== '') return fromAlt
    return `image-${position + 1}`
  }
  return leaf.slice(0, 80)
}
