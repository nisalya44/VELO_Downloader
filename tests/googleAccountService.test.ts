import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { GoogleAccountService, NOT_CONFIGURED_MESSAGE } from '../src/main/account/GoogleAccountService.ts'

const CLIENT_ID = '123456-abc.apps.googleusercontent.com'
const CONFIG = { clientId: CLIENT_ID, clientSecret: 'secret' }

function idToken(nonce: string, extra: Record<string, unknown> = {}): string {
  const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'RS256' })}.${part({
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
    nonce,
    email: 'sam@example.com',
    email_verified: true,
    name: 'Sam Silva',
    picture: 'https://lh3.googleusercontent.com/a/photo',
    ...extra
  })}.sig`
}

interface Harness {
  dir: string
  file: string
  opened: string[]
  states: string[]
  tokenRequests: URLSearchParams[]
  make(overrides?: Record<string, unknown>): InstanceType<typeof GoogleAccountService>
  cleanup(): void
}

/**
 * A fake "default browser": instead of showing Google, it reads the authorization URL VELO opened and
 * calls `respond` with the loopback redirect address, exactly as Google's redirect would.
 */
function harness(
  respond: (authUrl: URL) => Promise<void> | void,
  tokenResponse: (body: URLSearchParams) => { status: number; body: unknown } = () => ({ status: 200, body: {} })
): Harness {
  const dir = mkdtempSync(join(tmpdir(), 'velo-account-'))
  const file = join(dir, 'google-account.json')
  const opened: string[] = []
  const states: string[] = []
  const tokenRequests: URLSearchParams[] = []

  const fakeFetch = (async (_url: string, init: { body: string }) => {
    const body = new URLSearchParams(init.body)
    tokenRequests.push(body)
    const { status, body: json } = tokenResponse(body)
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch

  return {
    dir,
    file,
    opened,
    states,
    tokenRequests,
    make: (overrides = {}) =>
      new GoogleAccountService({
        config: CONFIG,
        file,
        fetch: fakeFetch,
        openExternal: async (url: string) => {
          opened.push(url)
          // Google redirects asynchronously, after the browser has opened.
          setTimeout(() => void respond(new URL(url)), 10)
        },
        onChange: (state: { status: string }) => states.push(state.status),
        ...overrides
      }),
    cleanup: () => rmSync(dir, { recursive: true, force: true })
  }
}

async function redirect(authUrl: URL, params: Record<string, string>): Promise<Response> {
  const target = new URL(authUrl.searchParams.get('redirect_uri') as string)
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value)
  return fetch(target)
}

test('a full sign-in stores the profile, uses PKCE and signs out cleanly', async () => {
  let nonce = ''
  const h = harness(
    async (authUrl) => {
      nonce = authUrl.searchParams.get('nonce') as string
      const response = await redirect(authUrl, { state: authUrl.searchParams.get('state') as string, code: 'auth-code' })
      assert.equal(response.status, 200)
      assert.match(await response.text(), /Return to VELO/)
    },
    () => ({ status: 200, body: { id_token: idToken(nonce) } })
  )
  try {
    const service = h.make()
    assert.deepEqual(service.getState(), { status: 'signed-out', configured: true, error: null })

    const state = await service.signIn()
    assert.equal(state.status, 'signed-in')
    assert.deepEqual((state as { profile: unknown }).profile, {
      email: 'sam@example.com',
      name: 'Sam Silva',
      pictureUrl: 'https://lh3.googleusercontent.com/a/photo'
    })
    assert.deepEqual(h.states, ['signing-in', 'signed-in'])

    // Google was opened on its own host, with PKCE, and the code exchange proved the verifier.
    assert.equal(new URL(h.opened[0] as string).origin, 'https://accounts.google.com')
    const request = h.tokenRequests[0] as URLSearchParams
    assert.equal(request.get('grant_type'), 'authorization_code')
    assert.equal(request.get('code'), 'auth-code')
    assert.equal(request.get('client_secret'), 'secret')
    const challenge = new URL(h.opened[0] as string).searchParams.get('code_challenge')
    const { challengeFor } = await import('../src/main/account/googleOAuth.ts')
    assert.equal(challengeFor(request.get('code_verifier') as string), challenge)

    // Only the profile is remembered: no tokens or codes on disk.
    const saved = readFileSync(h.file, 'utf8')
    assert.match(saved, /sam@example\.com/)
    assert.doesNotMatch(saved, /auth-code|id_token|secret/)

    // A restart remembers the account.
    assert.equal(h.make().getState().status, 'signed-in')

    // Signing out forgets it, on disk too.
    const out = await service.signOut()
    assert.deepEqual(out, { status: 'signed-out', configured: true, error: null })
    assert.equal(existsSync(h.file), false)
    assert.equal(h.make().getState().status, 'signed-out')
  } finally {
    h.cleanup()
  }
})

test('without a client ID, sign-in explains how to set it up and opens nothing', async () => {
  const h = harness(() => undefined)
  try {
    const service = h.make({ config: null })
    const state = await service.signIn()
    assert.deepEqual(state, { status: 'signed-out', configured: false, error: NOT_CONFIGURED_MESSAGE })
    assert.equal(h.opened.length, 0)
  } finally {
    h.cleanup()
  }
})

test('declining on Google ends the attempt without signing in', async () => {
  const h = harness(async (authUrl) => {
    await redirect(authUrl, { state: authUrl.searchParams.get('state') as string, error: 'access_denied' })
  })
  try {
    const state = await h.make().signIn()
    assert.deepEqual(state, { status: 'signed-out', configured: true, error: 'Google sign-in was cancelled.' })
    assert.equal(h.tokenRequests.length, 0)
  } finally {
    h.cleanup()
  }
})

test('a forged redirect with the wrong state is refused and does not end the real sign-in', async () => {
  let nonce = ''
  const statuses: number[] = []
  const h = harness(
    async (authUrl) => {
      nonce = authUrl.searchParams.get('nonce') as string
      statuses.push((await redirect(authUrl, { state: 'forged', code: 'evil-code' })).status)
      statuses.push((await redirect(authUrl, { state: authUrl.searchParams.get('state') as string, code: 'real-code' })).status)
    },
    () => ({ status: 200, body: { id_token: idToken(nonce) } })
  )
  try {
    const state = await h.make().signIn()
    assert.equal(state.status, 'signed-in')
    assert.deepEqual(statuses, [400, 200])
    assert.equal((h.tokenRequests[0] as URLSearchParams).get('code'), 'real-code')
  } finally {
    h.cleanup()
  }
})

test('the loopback server rejects a wrong Host header (DNS rebinding) and non-GET requests', async () => {
  const outcomes: number[] = []
  let nonce = ''
  const h = harness(
    async (authUrl) => {
      nonce = authUrl.searchParams.get('nonce') as string
      const redirectUri = new URL(authUrl.searchParams.get('redirect_uri') as string)
      const state = authUrl.searchParams.get('state') as string
      const { request } = await import('node:http')
      const send = (method: string, host: string): Promise<number> =>
        new Promise((resolve) => {
          const req = request(
            { host: '127.0.0.1', port: redirectUri.port, path: `${redirectUri.pathname}?state=${state}&code=x`, method, headers: { host } },
            (res) => {
              res.resume()
              resolve(res.statusCode ?? 0)
            }
          )
          req.end()
        })
      outcomes.push(await send('GET', 'attacker.example'))
      outcomes.push(await send('POST', `127.0.0.1:${redirectUri.port}`))
      await redirect(authUrl, { state, code: 'real-code' })
    },
    () => ({ status: 200, body: { id_token: idToken(nonce) } })
  )
  try {
    assert.equal((await h.make().signIn()).status, 'signed-in')
    assert.deepEqual(outcomes, [400, 405])
    assert.equal((h.tokenRequests[0] as URLSearchParams).get('code'), 'real-code')
  } finally {
    h.cleanup()
  }
})

test('a token for another app, or Google rejecting the code, fails with a readable reason', async () => {
  let nonce = ''
  const respond = async (authUrl: URL): Promise<void> => {
    nonce = authUrl.searchParams.get('nonce') as string
    await redirect(authUrl, { state: authUrl.searchParams.get('state') as string, code: 'c' })
  }

  const wrongApp = harness(respond, () => ({ status: 200, body: { id_token: idToken(nonce, { aud: 'other.apps.googleusercontent.com' }) } }))
  try {
    const state = await wrongApp.make().signIn()
    assert.equal(state.status, 'signed-out')
    assert.match((state as { error: string }).error, /different app/)
  } finally {
    wrongApp.cleanup()
  }

  const rejected = harness(respond, () => ({ status: 400, body: { error: 'invalid_client' } }))
  try {
    const state = await rejected.make().signIn()
    assert.match((state as { error: string }).error, /HTTP 400: invalid_client/)
    assert.equal(existsSync(rejected.file), false)
  } finally {
    rejected.cleanup()
  }
})

test('cancelling while waiting returns to signed-out without an error', async () => {
  const h = harness(() => undefined)
  try {
    const service = h.make()
    const pending = service.signIn()
    assert.equal(service.getState().status, 'signing-in')
    await new Promise((resolve) => setTimeout(resolve, 50))
    service.cancelSignIn()
    assert.deepEqual(await pending, { status: 'signed-out', configured: true, error: null })
  } finally {
    h.cleanup()
  }
})

test('a sign-in nobody completes times out', async () => {
  const h = harness(() => undefined)
  try {
    const state = await h.make({ timeoutMs: 80 }).signIn()
    assert.equal(state.status, 'signed-out')
    assert.match((state as { error: string }).error, /timed out/)
  } finally {
    h.cleanup()
  }
})

test('a browser that cannot be opened is reported', async () => {
  const h = harness(() => undefined)
  try {
    const state = await h.make({ openExternal: async () => { throw new Error('no browser') } }).signIn()
    assert.match((state as { error: string }).error, /default browser/)
  } finally {
    h.cleanup()
  }
})

test('a damaged account file is ignored rather than crashing', () => {
  const h = harness(() => undefined)
  try {
    writeFileSync(h.file, '{not json')
    assert.equal(h.make().getState().status, 'signed-out')
    writeFileSync(h.file, JSON.stringify({ profile: { email: 42 } }))
    assert.equal(h.make().getState().status, 'signed-out')
  } finally {
    h.cleanup()
  }
})
