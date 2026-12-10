import { readFileSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname } from 'node:path'
import type { AccountProfile, AccountState } from '../../shared/account.ts'
import { getGoogleAuthenticationUrl } from '../browser/googleAuth.ts'
import {
  CALLBACK_PATH,
  GOOGLE_TOKEN_ENDPOINT,
  buildAuthorizationUrl,
  callbackPage,
  createPkcePair,
  createRandomToken,
  parseAuthorizationCallback,
  sanitizePictureUrl,
  verifyIdToken,
  type CallbackResult
} from './googleOAuth.ts'
import type { GoogleOAuthConfig } from './googleOAuthConfig.ts'

export const SIGN_IN_TIMEOUT_MS = 5 * 60_000
const TOKEN_REQUEST_TIMEOUT_MS = 15_000
const STORE_VERSION = 1

export const NOT_CONFIGURED_MESSAGE =
  'Google sign-in is not set up yet. Add your Google OAuth client ID as described in GOOGLE_SIGN_IN.md, then restart VELO.'

export interface GoogleAccountServiceOptions {
  /** Null when no valid Google OAuth client ID is set up. */
  config: GoogleOAuthConfig | null
  /** Where the signed-in profile is remembered (name, email and picture address only). */
  file: string
  /** Opens a validated https://accounts.google.com address in the user's default browser. */
  openExternal(url: string): Promise<void>
  fetch?: typeof fetch
  now?: () => number
  timeoutMs?: number
  onChange?: (state: AccountState) => void
}

/** One sign-in attempt. cancel() ends it from outside; aborted stops a late result from being used. */
interface Flow {
  aborted: boolean
  settle: () => void
}

type Outcome = CallbackResult | { kind: 'cancelled' } | { kind: 'timeout' }

function loadProfile(file: string): AccountProfile | null {
  try {
    const stored: unknown = JSON.parse(readFileSync(file, 'utf8'))
    const profile = (stored as { profile?: Partial<AccountProfile> } | null)?.profile
    if (typeof profile?.email !== 'string' || profile.email === '' || typeof profile.name !== 'string') return null
    return {
      email: profile.email.slice(0, 254),
      name: profile.name.slice(0, 120),
      pictureUrl: sanitizePictureUrl(profile.pictureUrl)
    }
  } catch {
    return null
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message !== '' ? error.message : 'Google sign-in failed.'
}

/**
 * "Sign in with Google" for VELO itself. The user signs in on Google's own page in their default
 * browser (Google does not allow this inside embedded browsers), and VELO only keeps the name,
 * email and picture address it is shown. No access or refresh tokens are stored.
 */
export class GoogleAccountService {
  private profile: AccountProfile | null
  private flow: Flow | null = null
  private lastError: string | null = null
  private disposed = false
  private readonly options: GoogleAccountServiceOptions

  constructor(options: GoogleAccountServiceOptions) {
    this.options = options
    this.profile = loadProfile(options.file)
  }

  getState(): AccountState {
    if (this.profile !== null) return { status: 'signed-in', profile: { ...this.profile } }
    if (this.flow !== null) return { status: 'signing-in' }
    return { status: 'signed-out', configured: this.options.config !== null, error: this.lastError }
  }

  /** Runs the whole sign-in and resolves with the final state. It never rejects. */
  async signIn(): Promise<AccountState> {
    if (this.disposed || this.flow !== null || this.profile !== null) return this.getState()

    const config = this.options.config
    if (config === null) {
      this.lastError = NOT_CONFIGURED_MESSAGE
      this.emit()
      return this.getState()
    }

    const flow: Flow = { aborted: false, settle: () => undefined }
    this.flow = flow
    this.lastError = null
    this.emit()

    let profile: AccountProfile | null = null
    try {
      profile = await this.runFlow(config, flow)
    } catch (error) {
      this.lastError = messageOf(error)
    }

    this.flow = null
    if (profile !== null && !flow.aborted && !this.disposed) {
      this.profile = profile
      this.lastError = null
      await this.save(profile)
    }
    this.emit()
    return this.getState()
  }

  cancelSignIn(): AccountState {
    this.abortFlow()
    return this.getState()
  }

  async signOut(): Promise<AccountState> {
    this.abortFlow()
    this.profile = null
    this.lastError = null
    await rm(this.options.file, { force: true }).catch(() => undefined)
    this.emit()
    return this.getState()
  }

  dispose(): void {
    this.disposed = true
    this.abortFlow()
  }

  // ---------------------------------------------------------------- internals

  private abortFlow(): void {
    if (this.flow === null) return
    this.flow.aborted = true
    this.flow.settle()
  }

  private emit(): void {
    try {
      this.options.onChange?.(this.getState())
    } catch {
      // A failing listener must never break sign-in.
    }
  }

  private async save(profile: AccountProfile): Promise<void> {
    const file = this.options.file
    const temporary = `${file}.tmp`
    try {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(temporary, JSON.stringify({ version: STORE_VERSION, profile }), 'utf8')
      await rename(temporary, file)
    } catch {
      // Signed in for this session; the account just will not be remembered after a restart.
      console.warn('[VELO] Could not save the signed-in account.')
    }
  }

  private async runFlow(config: GoogleOAuthConfig, flow: Flow): Promise<AccountProfile | null> {
    const pkce = createPkcePair()
    const state = createRandomToken()
    const nonce = createRandomToken()
    const server = createServer()
    let timer: NodeJS.Timeout | undefined

    try {
      const port = await listenOnLoopback(server)
      const redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`
      const authUrl = getGoogleAuthenticationUrl(
        buildAuthorizationUrl({
          clientId: config.clientId,
          redirectUri,
          state,
          nonce,
          codeChallenge: pkce.challenge
        })
      )
      if (authUrl === null) throw new Error('VELO built an invalid Google sign-in address.')

      // Listening starts before the browser opens, so the redirect can never arrive too early.
      const outcome = new Promise<Outcome>((resolve) => {
        let settled = false
        const settle = (result: Outcome): void => {
          if (settled) return
          settled = true
          resolve(result)
        }
        flow.settle = () => settle({ kind: 'cancelled' })
        timer = setTimeout(() => settle({ kind: 'timeout' }), this.options.timeoutMs ?? SIGN_IN_TIMEOUT_MS)
        server.on('request', (request, response) => {
          const result = answerRequest(request, response, port, state)
          if (result !== null) settle(result)
        })
      })

      try {
        await this.options.openExternal(authUrl)
      } catch {
        throw new Error('VELO could not open your default browser for Google sign-in.')
      }

      const result = await outcome
      switch (result.kind) {
        case 'cancelled':
          return null
        case 'timeout':
          throw new Error('Google sign-in timed out. Try again when you are ready.')
        case 'denied':
          throw new Error('Google sign-in was cancelled.')
        case 'error':
          throw new Error(result.reason)
        case 'code': {
          const profile = await this.exchangeCode(config, result.code, redirectUri, pkce.verifier, nonce)
          return flow.aborted ? null : profile
        }
        default:
          return null
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      server.close()
      server.closeAllConnections()
    }
  }

  private async exchangeCode(
    config: GoogleOAuthConfig,
    code: string,
    redirectUri: string,
    verifier: string,
    nonce: string
  ): Promise<AccountProfile> {
    const body = new URLSearchParams({
      code,
      client_id: config.clientId,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier
    })
    if (config.clientSecret !== null) body.set('client_secret', config.clientSecret)

    const request = this.options.fetch ?? globalThis.fetch
    let response: Response
    try {
      response = await request(GOOGLE_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS)
      })
    } catch {
      throw new Error('VELO could not reach Google to finish signing in. Check your connection and try again.')
    }

    let payload: unknown = null
    try {
      payload = await response.json()
    } catch {
      // Handled below.
    }
    const fields = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>

    if (!response.ok) {
      const reason = typeof fields['error'] === 'string' && /^[a-z_]{1,40}$/.test(fields['error']) ? `: ${fields['error']}` : ''
      throw new Error(`Google rejected the sign-in (HTTP ${response.status}${reason}).`)
    }
    if (typeof fields['id_token'] !== 'string') throw new Error('Google did not return a sign-in token.')

    return verifyIdToken(fields['id_token'], {
      clientId: config.clientId,
      nonce,
      now: (this.options.now ?? Date.now)()
    })
  }
}

function listenOnLoopback(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    // Port 0 lets the system pick a free one. Only this computer can reach 127.0.0.1.
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve((server.address() as AddressInfo).port)
    })
  })
}

/**
 * Answers one request on the loopback server. Returns a result only for a genuine redirect (right
 * path and state), so a stray or forged request cannot end the sign-in.
 */
function answerRequest(
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
  state: string
): CallbackResult | null {
  // The Host check stops DNS-rebinding pages from talking to this server.
  if (request.headers.host !== `127.0.0.1:${port}`) {
    response.writeHead(400).end()
    return null
  }
  if (request.method !== 'GET') {
    response.writeHead(405, { allow: 'GET' }).end()
    return null
  }

  const result = parseAuthorizationCallback(request.url, state)
  if (result.kind === 'ignore') {
    response.writeHead(404).end()
    return null
  }
  if (result.kind === 'mismatch') {
    response.writeHead(400).end()
    return null
  }

  response
    .writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      connection: 'close'
    })
    .end(callbackPage(result.kind === 'code' ? 'done' : 'failed'))
  return result
}
