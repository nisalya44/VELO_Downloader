const MAX_FAVICON_URL_LENGTH = 4096

/**
 * Selects a safe favicon URL supplied by Electron.
 * HTTPS is preferred; HTTP is accepted as a fallback.
 * Unsupported schemes and credential-bearing URLs are rejected.
 */
export function selectFaviconUrl(favicons: readonly string[]): string | null {
  let httpFallback: string | null = null

  for (const candidate of favicons) {
    if (candidate.length === 0 || candidate.length > MAX_FAVICON_URL_LENGTH) continue

    try {
      const url = new URL(candidate)

      if (url.username !== '' || url.password !== '') continue

      if (url.protocol === 'https:') return url.href

      if (url.protocol === 'http:' && httpFallback === null) {
        httpFallback = url.href
      }
    } catch {
      // Ignore malformed favicon URLs.
    }
  }

  return httpFallback
}