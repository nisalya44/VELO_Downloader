/**
 * Pure helpers for Google's OAuth 2.0 flow for installed (desktop) apps (RFC 8252 + PKCE).
 * No Electron imports, so everything here is unit-tested directly.
 *
 * The flow: VELO opens Google in the user's default browser, Google redirects back to a
 * short-lived loopback address that only VELO listens on, VELO exchanges the code for an
 * ID token over HTTPS and reads the user's name and email from it.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { AccountProfile } from '../../shared/account.ts'

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
export const GOOGLE_SCOPES = 'openid email profile'
export const CALLBACK_PATH = '/oauth2callback'

const VALID_ISSUERS: ReadonlySet<string> = new Set(['https://accounts.google.com', 'accounts.google.com'])
const CLOCK_SKEW_SECONDS = 120
const MAX_CODE_LENGTH = 2048
const MAX_NAME_LENGTH = 120
const MAX_EMAIL_LENGTH = 254

export interface PkcePair {
  verifier: string
  challenge: string
}

/** The S256 code challenge for a verifier (RFC 7636, section 4.2). */
export function challengeFor(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

export function createPkcePair(random: (size: number) => Buffer = randomBytes): PkcePair {
  const verifier = random(32).toString('base64url')
  return { verifier, challenge: challengeFor(verifier) }
}

/** An unguessable value for the OAuth state and nonce parameters. */
export function createRandomToken(random: (size: number) => Buffer = randomBytes): string {
  return random(24).toString('base64url')
}

export interface AuthorizationRequest {
  clientId: string
  redirectUri: string
  state: string
  nonce: string
  codeChallenge: string
}

export function buildAuthorizationUrl(request: AuthorizationRequest): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT)
  url.searchParams.set('client_id', request.clientId)
  url.searchParams.set('redirect_uri', request.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', GOOGLE_SCOPES)
  url.searchParams.set('state', request.state)
  url.searchParams.set('nonce', request.nonce)
  url.searchParams.set('code_challenge', request.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  // Always let the user pick the account, so a second Google account can be chosen.
  url.searchParams.set('prompt', 'select_account')
  return url.href
}

export type CallbackResult =
  | { kind: 'code'; code: string }
  | { kind: 'denied' }
  | { kind: 'error'; reason: string }
  /** The state value is wrong: a stray or forged request. It must not end a genuine sign-in. */
  | { kind: 'mismatch' }
  /** Not the OAuth redirect (for example a favicon request). */
  | { kind: 'ignore' }

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Reads the request Google's redirect sent to the loopback server. */
export function parseAuthorizationCallback(requestUrl: string | undefined, expectedState: string): CallbackResult {
  if (requestUrl === undefined) return { kind: 'ignore' }

  let url: URL
  try {
    url = new URL(requestUrl, 'http://127.0.0.1')
  } catch {
    return { kind: 'ignore' }
  }
  if (url.pathname !== CALLBACK_PATH) return { kind: 'ignore' }

  const state = url.searchParams.get('state')
  if (state === null || !sameText(state, expectedState)) return { kind: 'mismatch' }

  const error = url.searchParams.get('error')
  if (error !== null) {
    return error === 'access_denied' ? { kind: 'denied' } : { kind: 'error', reason: 'Google reported a sign-in error.' }
  }

  const code = url.searchParams.get('code')
  if (code === null || code === '' || code.length > MAX_CODE_LENGTH) {
    return { kind: 'error', reason: 'Google did not return a sign-in code.' }
  }
  return { kind: 'code', code }
}

/** Only Google's own picture hosts are shown; anything else falls back to the user's initials. */
export function sanitizePictureUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw === '' || raw.length > 512) return null
  try {
    const url = new URL(raw)
    const host = url.hostname.toLowerCase()
    const googleHost = host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com')
    if (url.protocol !== 'https:' || !googleHost || url.username !== '' || url.password !== '' || url.port !== '') {
      return null
    }
    return url.href
  } catch {
    return null
  }
}

export interface IdTokenExpectations {
  clientId: string
  nonce: string
  /** Current time in milliseconds. */
  now: number
}

function decodePayload(idToken: string): Record<string, unknown> {
  const parts = idToken.split('.')
  if (parts.length !== 3 || parts.some((part) => part === '')) throw new Error('Google returned an invalid sign-in token.')
  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[1] as string, 'base64url').toString('utf8'))
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) throw new Error('not an object')
    return payload as Record<string, unknown>
  } catch {
    throw new Error('Google returned an invalid sign-in token.')
  }
}

/**
 * Checks the ID token claims and returns the account. The token came straight from Google's
 * token endpoint over HTTPS, so its signature is not re-verified (Google's documented rule for
 * this flow); issuer, audience, expiry and nonce are.
 */
export function verifyIdToken(idToken: string, expected: IdTokenExpectations): AccountProfile {
  const claims = decodePayload(idToken)

  if (typeof claims['iss'] !== 'string' || !VALID_ISSUERS.has(claims['iss'])) {
    throw new Error('The sign-in token was not issued by Google.')
  }

  const audience = claims['aud']
  const audienceMatches = Array.isArray(audience) ? audience.includes(expected.clientId) : audience === expected.clientId
  if (!audienceMatches) throw new Error('The sign-in token was issued for a different app.')

  const nowSeconds = Math.floor(expected.now / 1000)
  if (typeof claims['exp'] !== 'number' || claims['exp'] + CLOCK_SKEW_SECONDS < nowSeconds) {
    throw new Error('The sign-in token has expired.')
  }

  if (typeof claims['nonce'] !== 'string' || !sameText(claims['nonce'], expected.nonce)) {
    throw new Error('The sign-in token did not match this sign-in attempt.')
  }

  const email = claims['email']
  if (typeof email !== 'string' || email === '' || email.length > MAX_EMAIL_LENGTH) {
    throw new Error('Google did not share an email address.')
  }
  if (claims['email_verified'] !== true && claims['email_verified'] !== 'true') {
    throw new Error('This Google account has no verified email address.')
  }

  const rawName = typeof claims['name'] === 'string' ? claims['name'].trim() : ''
  const name = (rawName !== '' ? rawName : (email.split('@')[0] ?? email)).slice(0, MAX_NAME_LENGTH)

  return { email, name, pictureUrl: sanitizePictureUrl(claims['picture']) }
}

const PAGE_STYLE =
  'body{font-family:system-ui,sans-serif;background:#0a0a0f;color:#ececf3;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}' +
  'main{max-width:26rem;padding:2rem;text-align:center}h1{font-size:1.25rem}p{color:#a1a1b5;line-height:1.5}'

/** The small page the user sees in their browser after Google redirects back to VELO. */
export function callbackPage(kind: 'done' | 'failed'): string {
  const title = kind === 'done' ? 'Return to VELO' : 'Sign-in did not finish'
  const body =
    kind === 'done'
      ? 'You can close this tab. VELO will finish signing you in.'
      : 'Close this tab and try again from VELO.'
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>VELO</title>` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><style>${PAGE_STYLE}</style></head>` +
    `<body><main><h1>${title}</h1><p>${body}</p></main></body></html>`
  )
}
