/**
 * Fetch helpers for the download engine.
 *
 * Node's fetch checks certificates strictly and cannot repair a server that forgets to send its
 * intermediate certificate. The browser (Chromium) quietly fetches the missing piece, which is why
 * a video can play in VELO's browser yet fail to download. The fallback only retries through the
 * browser's own network stack after such a certificate error. Nothing is ever switched off.
 */

const CERTIFICATE_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_UNTRUSTED',
  'CERT_HAS_EXPIRED'
])

export function isCertificateError(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth += 1) {
    const { code, message, cause } = current as { code?: unknown; message?: unknown; cause?: unknown }
    if (typeof code === 'string' && CERTIFICATE_CODES.has(code)) return true
    if (typeof message === 'string' && /certificate|unable to verify|self[- ]signed/i.test(message)) return true
    current = cause
  }
  return false
}

/**
 * Uses the primary fetch; retries once with the fallback after a certificate failure or, when
 * listed in `retryStatuses`, after the server refuses the plain downloader (HTTP 401/403).
 * Servers that guard their video files often accept only a browser-like request.
 */
export function createFallbackFetch(
  primary: typeof fetch,
  fallback: typeof fetch,
  options: { retryStatuses?: readonly number[] } = {}
): typeof fetch {
  const retryStatuses = new Set(options.retryStatuses ?? [])
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    let response: Response
    try {
      response = await primary(input, init)
    } catch (error) {
      if (init?.signal?.aborted || !isCertificateError(error)) throw error
      return fallback(input, init)
    }
    if (!retryStatuses.has(response.status) || init?.signal?.aborted) return response
    await response.body?.cancel().catch(() => undefined)
    try {
      return await fallback(input, init)
    } catch (error) {
      if (init?.signal?.aborted) throw error
      // The retry itself failed: report the server's original refusal, which is the useful fact.
      return new Response(null, { status: response.status })
    }
  }) as typeof fetch
}

/** A Chrome-style User-Agent. Many video servers refuse requests that call themselves "node". */
export function browserLikeUserAgent(): string {
  const chrome = process.versions.chrome ?? '130.0.0.0'
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`
}

/**
 * Makes requests look like the browser's own media request: a browser User-Agent and a Referer.
 * Browsers send only the site's address ("https://site/") as the Referer to another site, so that
 * form is tried first. If the server refuses it, the full page address is tried once.
 */
export function withRefererFetch(base: typeof fetch, referer: string): typeof fetch {
  const forms: string[] = []
  try {
    forms.push(`${new URL(referer).origin}/`)
  } catch {
    // not a URL: only the stored value is used
  }
  if (!forms.includes(referer)) forms.push(referer)

  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    let response: Response | null = null
    for (const [index, value] of forms.entries()) {
      const headers = new Headers(init?.headers)
      headers.set('referer', value)
      if (!headers.has('user-agent')) headers.set('user-agent', browserLikeUserAgent())
      if (!headers.has('accept-language')) headers.set('accept-language', 'en-US,en;q=0.9')
      response = await base(input, { ...init, headers })
      const refused = response.status === 401 || response.status === 403
      if (!refused || index === forms.length - 1 || init?.signal?.aborted) return response
      await response.body?.cancel().catch(() => undefined)
    }
    return response as Response
  }) as typeof fetch
}
