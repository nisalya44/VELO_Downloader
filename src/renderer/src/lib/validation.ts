/** Input validation for the Settings page. Pure functions with no imports so they can be unit-tested directly. */

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; reason: string }

export const CONCURRENCY_MIN = 1
export const CONCURRENCY_MAX = 6

/** Forces a concurrent-download count into the supported range. */
export function clampConcurrency(value: number): number {
  if (!Number.isFinite(value)) return CONCURRENCY_MIN
  return Math.min(CONCURRENCY_MAX, Math.max(CONCURRENCY_MIN, Math.round(value)))
}

/**
 * Checks a home page address typed in Settings. This is a convenience check for the form;
 * the main process enforces the real navigation policy (http and https only) in Phase 3.
 */
export function parseHomePage(input: string): ValidationResult<string> {
  const text = input.trim()
  if (text === '') return { ok: false, reason: 'Enter a web address.' }

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, reason: 'Enter a full address, for example https://example.com' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'Only http and https addresses are allowed.' }
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'Addresses with a user name or password are not allowed.' }
  }
  if (url.hostname === '') return { ok: false, reason: 'The address has no host name.' }
  return { ok: true, value: url.href }
}