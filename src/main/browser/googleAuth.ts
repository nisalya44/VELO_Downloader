const GOOGLE_AUTH_HOST = 'accounts.google.com'
const MAX_AUTH_URL_LENGTH = 2081

/**
 * Identifies Google Accounts URLs, including unsafe variants.
 * Trailing dots are treated as the same hostname for blocking purposes.
 */
export function isGoogleAccountsHost(rawUrl: string): boolean {
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase().replace(/\.+$/, '')
    return hostname === GOOGLE_AUTH_HOST
  } catch {
    return false
  }
}

/**
 * Returns a safe normalized HTTPS Google Accounts URL.
 * Rejects credentials, unexpected ports, whitespace and oversized URLs.
 */
export function getGoogleAuthenticationUrl(rawUrl: string): string | null {
  if (
    rawUrl.length === 0 ||
    rawUrl.length > MAX_AUTH_URL_LENGTH ||
    rawUrl.trim() !== rawUrl ||
    !isGoogleAccountsHost(rawUrl)
  ) {
    return null
  }

  try {
    const url = new URL(rawUrl)

    if (
      url.protocol !== 'https:' ||
      url.hostname !== GOOGLE_AUTH_HOST ||
      url.username !== '' ||
      url.password !== '' ||
      url.port !== ''
    ) {
      return null
    }

    if (url.href.length > MAX_AUTH_URL_LENGTH) return null

    return url.href
  } catch {
    return null
  }
}