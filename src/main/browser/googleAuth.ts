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

const MAX_EMBEDDED_AUTH_URL_LENGTH = 8192

export type GoogleAccountsNavigation = 'not-google' | 'allowed' | 'blocked'

/**
 * Decides whether a navigation to Google Accounts may load inside a VELO tab.
 * 'allowed': exact accounts.google.com over HTTPS, no credentials, no port.
 * 'blocked': Google Accounts under an unsafe form (HTTP, credentials, port, trailing dot, oversized).
 * 'not-google': any other address; the normal navigation rules apply.
 */
export function checkGoogleAccountsNavigation(rawUrl: string): GoogleAccountsNavigation {
  if (!isGoogleAccountsHost(rawUrl)) return 'not-google'
  if (rawUrl.length > MAX_EMBEDDED_AUTH_URL_LENGTH) return 'blocked'

  try {
    const url = new URL(rawUrl)
    const safe =
      url.protocol === 'https:' &&
      url.hostname === GOOGLE_AUTH_HOST &&
      url.username === '' &&
      url.password === '' &&
      url.port === ''
    return safe ? 'allowed' : 'blocked'
  } catch {
    return 'blocked'
  }
}
