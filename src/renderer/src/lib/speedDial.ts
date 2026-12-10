export const SPEED_DIAL_LIMIT = 8

export interface SpeedDialSite {
  id: string
  name: string
  url: string
  /** Best icon learned from visiting the site in a tab, or null. */
  icon: string | null
}

/** Host without a leading "www.", used to match a tab to a speed dial site. */
export function siteKey(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

export type ParsedSite = { ok: true; url: string; host: string } | { ok: false; reason: string }

/** Accepts "youtube.com", "https://youtube.com/…" and similar. Only web addresses are allowed. */
export function parseSiteUrl(input: string): ParsedSite {
  const trimmed = input.trim()
  if (trimmed === '') return { ok: false, reason: 'Enter a website address.' }
  if (/\s/.test(trimmed)) return { ok: false, reason: 'A website address cannot contain spaces.' }

  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return { ok: false, reason: 'That does not look like a website address.' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'Only http and https addresses can be added.' }
  }
  if (url.username || url.password) return { ok: false, reason: 'Addresses with a username or password cannot be added.' }
  if (!url.hostname.includes('.') && url.hostname !== 'localhost') {
    return { ok: false, reason: 'Include the full domain, for example youtube.com.' }
  }
  return { ok: true, url: url.href, host: url.hostname.toLowerCase().replace(/^www\./, '') }
}

/** "youtube.com" → "Youtube", "en.wikipedia.org" → "Wikipedia". */
export function nameFromHost(host: string): string {
  const parts = host.split('.')
  const main = parts.length >= 2 ? parts[parts.length - 2] : parts[0]
  return main.charAt(0).toUpperCase() + main.slice(1)
}

/**
 * Logo sources, best first: the icon the site itself declared while open in a tab,
 * then the site's own touch icon and favicon. Everything comes from the site, nothing
 * from a third-party icon service.
 */
export function iconCandidates(site: SpeedDialSite): string[] {
  const list: string[] = []
  if (site.icon) list.push(site.icon)
  try {
    const origin = new URL(site.url).origin
    list.push(`${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`)
  } catch {
    // An unreadable address simply falls back to the monogram.
  }
  return list
}

export function monogram(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase()
  return (name.trim().slice(0, 2) || '?').replace(/^./, (c) => c.toUpperCase())
}
