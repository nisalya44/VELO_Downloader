/**
 * Captions (subtitles): what a video offers, and how the choice travels with a download.
 *
 * Two kinds exist. "site" captions are named by a language code that yt-dlp understands, and are
 * fetched by it. "file" captions are a .vtt/.srt/.ass address the web page itself uses.
 */

export type CaptionTrack =
  | { kind: 'site'; lang: string; label: string }
  | { kind: 'file'; lang: string; label: string; url: string; referer: string | null }

/** A caption file seen on the open page. */
export interface PageCaption {
  url: string
  lang: string | null
  label: string | null
  /** The video it is attached to, when the page says so. */
  mediaUrl: string | null
}

export const MAX_SELECTED_CAPTIONS = 20
const MAX_LISTED_CAPTIONS = 60
const CAPTION_PARAM = 'velo_captions'
const LANGUAGE = /^[A-Za-z0-9_-]{1,35}$/
const CAPTION_PATH = /\.(vtt|srt|ass|ssa)$/i
// Players also use .vtt files for the preview pictures on the seek bar. Those are not captions.
const NOT_CAPTIONS = /thumb|sprite|storyboard|preview|chapter/i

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

export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' }).of(code.replace(/_/g, '-')) ?? code
  } catch {
    return code
  }
}

/** True for an address that looks like a caption file. */
export function isCaptionFileUrl(value: unknown): boolean {
  const url = httpUrl(value)
  return url !== null && CAPTION_PATH.test(url.pathname) && !NOT_CAPTIONS.test(url.pathname)
}

const NAMED_LANGUAGES: Record<string, string> = {
  english: 'en', sinhala: 'si', tamil: 'ta', hindi: 'hi', arabic: 'ar', french: 'fr', german: 'de',
  spanish: 'es', italian: 'it', japanese: 'ja', korean: 'ko', chinese: 'zh', russian: 'ru', portuguese: 'pt'
}

/** Reads the language out of names such as "movie.en.vtt", "en.vtt" or "Sinhala.srt". */
export function languageFromFileUrl(value: string): string | null {
  const url = httpUrl(value)
  if (url === null) return null
  const name = url.pathname.slice(url.pathname.lastIndexOf('/') + 1).replace(CAPTION_PATH, '').toLowerCase()
  const part = name.split(/[._ ]+/).at(-1) ?? ''
  if (NAMED_LANGUAGES[part]) return NAMED_LANGUAGES[part]
  const code = /(?:^|-)([a-z]{2})$/.exec(part)?.[1]
  return code !== undefined && languageName(code) !== code ? code : null
}

/**
 * Captions from yt-dlp's JSON. Every uploaded track is listed. Machine captions are limited to the
 * spoken language and English: sites such as YouTube otherwise offer over a hundred translations.
 */
export function siteCaptions(json: Record<string, unknown>): CaptionTrack[] {
  const tracks: CaptionTrack[] = []
  const covered = new Set<string>()
  const manual = record(json.subtitles) ?? {}
  const automatic = record(json.automatic_captions) ?? {}
  const add = (lang: string, label: string): void => {
    if (tracks.length >= MAX_LISTED_CAPTIONS) return
    tracks.push({ kind: 'site', lang, label })
    covered.add(lang.replace(/-orig$/, ''))
  }
  const nameOf = (list: unknown, lang: string): string => {
    const named = Array.isArray(list) ? list.map((entry) => record(entry)?.name).find((name) => typeof name === 'string' && name !== '') : null
    return typeof named === 'string' ? named.slice(0, 60) : languageName(lang)
  }

  for (const [lang, list] of Object.entries(manual)) {
    if (lang !== 'live_chat' && LANGUAGE.test(lang)) add(lang, nameOf(list, lang))
  }
  const original = Object.keys(automatic).find((lang) => lang.endsWith('-orig') && LANGUAGE.test(lang))
  const spoken = original ?? (typeof json.language === 'string' && automatic[json.language] ? json.language : null)
  for (const lang of [spoken, 'en']) {
    if (lang === null || !LANGUAGE.test(lang) || !automatic[lang] || covered.has(lang.replace(/-orig$/, ''))) continue
    add(lang, `${languageName(lang.replace(/-orig$/, ''))} (auto-generated)`)
  }
  return tracks
}

/** Adds the caption files seen on the page to what the site itself reported. */
export function mergeCaptions(
  site: readonly CaptionTrack[],
  page: readonly PageCaption[],
  mediaUrl: string,
  referer: string | null
): CaptionTrack[] {
  const tracks = [...site]
  const seen = new Set<string>()
  const languages = new Set(site.map((track) => track.lang))
  for (const caption of page) {
    if (tracks.length >= MAX_LISTED_CAPTIONS) break
    const url = httpUrl(caption.url)
    if (url === null || seen.has(url.href) || NOT_CAPTIONS.test(url.pathname)) continue
    // Attached to a different video on the same page.
    if (caption.mediaUrl !== null && httpUrl(mediaUrl) !== null && caption.mediaUrl !== mediaUrl) continue
    seen.add(url.href)
    const given = caption.lang && LANGUAGE.test(caption.lang) ? caption.lang : languageFromFileUrl(url.href)
    if (given !== null && languages.has(given)) continue
    const fileName = url.pathname.slice(url.pathname.lastIndexOf('/') + 1).slice(0, 60)
    const label = caption.label?.trim().slice(0, 60) || (given !== null ? languageName(given) : fileName)
    tracks.push({ kind: 'file', lang: given ?? 'und', label, url: url.href, referer })
  }
  return tracks
}

/** Stores the chosen captions in the source URL's fragment, which is never sent to a server. */
export function withCaptions(sourceUrl: string, tracks: readonly CaptionTrack[]): string {
  if (tracks.length === 0) return sourceUrl
  const url = new URL(sourceUrl)
  const params = new URLSearchParams(url.hash.replace(/^#/, ''))
  params.set(CAPTION_PARAM, JSON.stringify(tracks.slice(0, MAX_SELECTED_CAPTIONS)))
  url.hash = params.toString()
  return url.toString()
}

export function readCaptions(sourceUrl: string): CaptionTrack[] {
  try {
    const stored = new URLSearchParams(new URL(sourceUrl).hash.replace(/^#/, '')).get(CAPTION_PARAM)
    const list: unknown = stored ? JSON.parse(stored) : []
    if (!Array.isArray(list)) return []
    const tracks: CaptionTrack[] = []
    for (const entry of list.slice(0, MAX_SELECTED_CAPTIONS)) {
      const item = record(entry)
      if (item === null || typeof item.lang !== 'string' || !LANGUAGE.test(item.lang)) continue
      const label = typeof item.label === 'string' ? item.label : item.lang
      if (item.kind === 'site') tracks.push({ kind: 'site', lang: item.lang, label })
      else if (item.kind === 'file' && httpUrl(item.url) !== null) {
        const referer = httpUrl(item.referer)?.href ?? null
        tracks.push({ kind: 'file', lang: item.lang, label, url: item.url as string, referer })
      }
    }
    return tracks
  } catch {
    return []
  }
}

/** Isolated-world script: the caption tracks of the page's own video elements. */
export const PAGE_CAPTION_SCRIPT = String.raw`
(() => Array.from(document.querySelectorAll('video > track')).slice(0, 40)
  .filter((track) => ['', 'subtitles', 'captions'].includes((track.getAttribute('kind') || '').toLowerCase()))
  .map((track) => ({
    url: track.src,
    lang: track.srclang || null,
    label: track.label || null,
    mediaUrl: track.parentElement.currentSrc || null
  })))()
`

export function parsePageCaptions(value: unknown): PageCaption[] {
  if (!Array.isArray(value)) return []
  const captions: PageCaption[] = []
  for (const entry of value.slice(0, 40)) {
    const item = record(entry)
    const url = item === null ? null : httpUrl(item.url)
    if (item === null || url === null) continue
    captions.push({
      url: url.href,
      lang: typeof item.lang === 'string' ? item.lang : null,
      label: typeof item.label === 'string' ? item.label : null,
      mediaUrl: httpUrl(item.mediaUrl)?.href ?? null
    })
  }
  return captions
}
