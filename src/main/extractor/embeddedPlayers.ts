/**
 * Finds video players embedded in a page (a YouTube iframe on a course site, for example).
 *
 * Many sites keep their video behind a login. The page itself then looks empty to the
 * extraction engine, which uses no cookies, while the embedded player's own address is
 * perfectly extractable. The host page is passed along as the Referer, because embedded
 * videos are often restricted to the site that embeds them.
 */

export type ProbeOrigin = 'detected' | 'embedded' | 'page' | 'link'

export interface ProbeCandidate {
  url: string
  /** The page that embeds the player, or null when the URL is the page itself. */
  referer: string | null
  /** Where the address came from. Shown to the person so they can tell sources apart. */
  origin?: ProbeOrigin
  /** Length the page's own player reported for this exact file. */
  durationSeconds?: number | null
  /** This address looks like an advertisement. */
  isAd?: boolean
  /** Read the whole playlist or Mix this address belongs to. */
  playlist?: boolean
}

export interface DetectedMediaInput {
  kind?: string
  url: string
  source: string
  container: string | null
  durationSeconds: number | null
  isAd?: boolean
}

const MAX_DETECTED = 3
/** Ads have their own small allowance, so they never take a real video's place. */
const MAX_AD_DETECTED = 3

/**
 * Turns the media the browser saw while the page played (HLS/DASH manifests and direct files)
 * into extraction candidates. Manifests come first: they are the page's real video, while a
 * direct file is more often a short clip or an advert. The page is sent as the Referer.
 */
export function detectedMediaCandidates(items: readonly DetectedMediaInput[], pageUrl: string): ProbeCandidate[] {
  const referer = refererFor(pageUrl)
  const rank = (item: DetectedMediaInput): number =>
    item.source === 'hls' || item.source === 'dash' ? 0 : (item.durationSeconds ?? 0) > 0 ? 1 : 2
  const seen = new Set<string>()
  const result: ProbeCandidate[] = []
  let real = 0
  let ads = 0
  const ordered = [...items].sort((a, b) => rank(a) - rank(b) || (b.durationSeconds ?? 0) - (a.durationSeconds ?? 0))
  for (const item of ordered) {
    const parsed = parse(item.url)
    if (parsed === null) continue
    parsed.hash = ''
    const url = parsed.toString()
    if (seen.has(url)) continue
    seen.add(url)
    if (item.isAd) {
      if (ads >= MAX_AD_DETECTED) continue
      ads += 1
      // The ad's own length: the page player's length belongs to the real video.
      result.push({ url, referer, origin: 'detected', isAd: true, durationSeconds: item.durationSeconds })
    } else {
      if (real >= MAX_DETECTED) continue
      real += 1
      result.push({ url, referer, origin: 'detected' })
    }
  }
  return result
}

const MAX_AUDIO_DETECTED = 25

/**
 * Like detectedMediaCandidates, but for the audio list: every file matters (a page can hold a whole
 * album), so audio files come first, then streams, then videos whose sound can be saved.
 */
export function audioMediaCandidates(items: readonly DetectedMediaInput[], pageUrl: string): ProbeCandidate[] {
  const referer = refererFor(pageUrl)
  const rank = (item: DetectedMediaInput): number =>
    item.kind === 'audio' ? 0 : item.source === 'hls' || item.source === 'dash' ? 1 : 2
  const seen = new Set<string>()
  const result: ProbeCandidate[] = []
  const ordered = [...items].sort((a, b) => Number(a.isAd === true) - Number(b.isAd === true) || rank(a) - rank(b))
  for (const item of ordered) {
    const parsed = parse(item.url)
    if (parsed === null) continue
    parsed.hash = ''
    const url = parsed.toString()
    if (seen.has(url)) continue
    seen.add(url)
    result.push({ url, referer, origin: 'detected', durationSeconds: item.durationSeconds, ...(item.isAd ? { isAd: true } : {}) })
    if (result.length >= MAX_AUDIO_DETECTED) break
  }
  return result
}

const MAX_CANDIDATES = 4
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com'
])
const YOUTUBE_ID = /^[\w-]{11}$/

function parse(value: string): URL | null {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

const YOUTUBE_PAGE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'])
// Watch Later and Liked videos need a login, so VELO can never read them.
const PRIVATE_LISTS = new Set(['WL', 'LL', 'LM'])

/**
 * A YouTube video opened from a playlist or a Mix ("watch?v=...&list=...") is two things: the one
 * video, and the list it belongs to. The page candidate only ever finds the video, so this adds the list.
 */
export function playlistCandidateFor(pageUrl: string): ProbeCandidate | null {
  const page = parse(pageUrl)
  if (page === null || !YOUTUBE_PAGE_HOSTS.has(page.hostname.toLowerCase()) || page.pathname !== '/watch') return null
  const list = page.searchParams.get('list')
  const video = page.searchParams.get('v')
  if (list === null || !/^[\w-]{10,64}$/.test(list) || PRIVATE_LISTS.has(list)) return null
  if (video === null || !YOUTUBE_ID.test(video)) return null
  // A Mix is built around the video it started from, so the address keeps both.
  const url = new URL(page.origin + '/watch')
  url.searchParams.set('v', video)
  url.searchParams.set('list', list)
  return { url: url.toString(), referer: null, origin: 'page', playlist: true }
}

/** Page address without the fragment, safe to send as a Referer. */
export function refererFor(pageUrl: string): string | null {
  const url = parse(pageUrl)
  if (url === null) return null
  url.hash = ''
  return url.toString()
}

function playerUrlsFor(frame: URL): string[] {
  const host = frame.hostname.toLowerCase()

  if (YOUTUBE_HOSTS.has(host)) {
    const [, section, id] = frame.pathname.split('/')
    if (section !== 'embed' || !id) return []
    // "videoseries" is a playlist embed. It is also 11 characters long, so check it first.
    if (id === 'videoseries') {
      const list = frame.searchParams.get('list')
      return list && /^[\w-]{10,64}$/.test(list) ? [`https://www.youtube.com/playlist?list=${list}`] : []
    }
    if (YOUTUBE_ID.test(id)) {
      // The normal watch page is the most reliable address; the embed URL is the fallback.
      return [`https://www.youtube.com/watch?v=${id}`, `https://www.youtube.com/embed/${id}`]
    }
    return []
  }

  if (host === 'player.vimeo.com' && /^\/video\/\d+/.test(frame.pathname)) {
    return [frame.toString()]
  }

  if ((host === 'www.dailymotion.com' || host === 'dailymotion.com') && /^\/embed\/video\/[\w]+/.test(frame.pathname)) {
    return [frame.toString()]
  }

  return []
}

/**
 * Turns the addresses of a tab's sub-frames into extraction candidates, most specific first.
 * The caller should try the page itself last.
 */
export function embeddedPlayerCandidates(frameUrls: readonly string[], pageUrl: string): ProbeCandidate[] {
  const referer = refererFor(pageUrl)
  const seen = new Set<string>()
  const candidates: ProbeCandidate[] = []

  for (const raw of frameUrls) {
    const frame = parse(raw)
    if (frame === null) continue
    for (const url of playerUrlsFor(frame)) {
      if (seen.has(url)) continue
      seen.add(url)
      candidates.push({ url, referer, origin: 'embedded' })
      if (candidates.length >= MAX_CANDIDATES) return candidates
    }
  }
  return candidates
}
