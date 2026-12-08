/**
 * Navigation policy: website navigation is limited to http and https.
 * Pure functions with no imports, so they can be unit-tested directly.
 */

export type UrlCheck = { ok: true; url: string } | { ok: false; reason: string }

export type AddressResolution =
  | { kind: 'navigate'; url: string }
  | { kind: 'search'; url: string }
  | { kind: 'blocked'; reason: string }

export const DEFAULT_SEARCH_URL = 'https://www.google.com/search?q='

const ALLOWED_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:'])
const BLOCKED_SCHEME = /^(javascript|data|file|blob|about|chrome|vbscript|view-source|ftp|mailto|ws|wss):/i
const EXPLICIT_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i
const HOST_LIKE = /^(localhost|(\d{1,3}\.){3}\d{1,3}|([a-z0-9-]+\.)+[a-z]{2,})(:\d{1,5})?([/?#].*)?$/i

/** Validates a full URL that is about to be navigated to. */
export function checkNavigationUrl(raw: string): UrlCheck {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return { ok: false, reason: 'Not a valid URL' }
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, reason: `Blocked protocol "${parsed.protocol}" - only http and https are allowed` }
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, reason: 'URLs with embedded credentials are not allowed' }
  }
  if (parsed.hostname === '') {
    return { ok: false, reason: 'URL has no host' }
  }
  return { ok: true, url: parsed.href }
}

/** Turns whatever the user typed in the address bar into a navigation, a search, or a block. */
export function resolveAddressInput(input: string): AddressResolution {
  const text = input.trim()
  if (text === '') return { kind: 'blocked', reason: 'Empty address' }
  if (BLOCKED_SCHEME.test(text)) {
    return { kind: 'blocked', reason: 'This kind of address cannot be opened in the browser' }
  }

  let candidate: string | null = null
  if (EXPLICIT_SCHEME.test(text)) candidate = text
  else if (HOST_LIKE.test(text)) candidate = `https://${text}`

  if (candidate === null) {
    return { kind: 'search', url: DEFAULT_SEARCH_URL + encodeURIComponent(text) }
  }
  const checked = checkNavigationUrl(candidate)
  return checked.ok ? { kind: 'navigate', url: checked.url } : { kind: 'blocked', reason: checked.reason }
}