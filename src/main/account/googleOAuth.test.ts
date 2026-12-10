import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import * as oauth from './googleOAuth.ts'

const CLIENT_ID = '123456-abc.apps.googleusercontent.com'
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0)

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`
}

function goodClaims(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    exp: Math.floor(NOW / 1000) + 3600,
    nonce: 'nonce-1',
    email: 'sam@example.com',
    email_verified: true,
    name: 'Sam Silva',
    picture: 'https://lh3.googleusercontent.com/a/photo=s96-c',
    ...extra
  }
}

const expected = { clientId: CLIENT_ID, nonce: 'nonce-1', now: NOW }

test('PKCE challenge matches the RFC 7636 test vector', () => {
  assert.equal(
    oauth.challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
  )
})

test('PKCE pairs are random, URL-safe and consistent', () => {
  const a = oauth.createPkcePair()
  const b = oauth.createPkcePair()
  assert.notEqual(a.verifier, b.verifier)
  assert.match(a.verifier, /^[A-Za-z0-9_-]{43,128}$/)
  assert.equal(a.challenge, oauth.challengeFor(a.verifier))
})

test('the authorization URL carries every required parameter', () => {
  const href = oauth.buildAuthorizationUrl({
    clientId: CLIENT_ID,
    redirectUri: 'http://127.0.0.1:5000/oauth2callback',
    state: 's',
    nonce: 'n',
    codeChallenge: 'c'
  })
  const url = new URL(href)
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
  assert.equal(url.searchParams.get('client_id'), CLIENT_ID)
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:5000/oauth2callback')
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('scope'), 'openid email profile')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('state'), 's')
  assert.equal(url.searchParams.get('nonce'), 'n')
  assert.equal(url.searchParams.get('code_challenge'), 'c')
})

test('callback: a valid redirect returns the code', () => {
  assert.deepEqual(oauth.parseAuthorizationCallback('/oauth2callback?state=abc&code=xyz', 'abc'), {
    kind: 'code',
    code: 'xyz'
  })
})

test('callback: a wrong or missing state is a mismatch, never a code', () => {
  assert.deepEqual(oauth.parseAuthorizationCallback('/oauth2callback?state=evil&code=xyz', 'abc'), { kind: 'mismatch' })
  assert.deepEqual(oauth.parseAuthorizationCallback('/oauth2callback?code=xyz', 'abc'), { kind: 'mismatch' })
})

test('callback: other paths are ignored', () => {
  assert.deepEqual(oauth.parseAuthorizationCallback('/favicon.ico', 'abc'), { kind: 'ignore' })
  assert.deepEqual(oauth.parseAuthorizationCallback(undefined, 'abc'), { kind: 'ignore' })
})

test('callback: access_denied and other errors are reported', () => {
  assert.deepEqual(oauth.parseAuthorizationCallback('/oauth2callback?state=abc&error=access_denied', 'abc'), {
    kind: 'denied'
  })
  assert.equal(oauth.parseAuthorizationCallback('/oauth2callback?state=abc&error=server_error', 'abc').kind, 'error')
  assert.equal(oauth.parseAuthorizationCallback('/oauth2callback?state=abc', 'abc').kind, 'error')
})

test('ID token: a valid token returns the profile', () => {
  assert.deepEqual(oauth.verifyIdToken(token(goodClaims()), expected), {
    email: 'sam@example.com',
    name: 'Sam Silva',
    pictureUrl: 'https://lh3.googleusercontent.com/a/photo=s96-c'
  })
})

test('ID token: the issuer may be written without https', () => {
  assert.equal(oauth.verifyIdToken(token(goodClaims({ iss: 'accounts.google.com' })), expected).email, 'sam@example.com')
})

test('ID token: the name falls back to the start of the email, and foreign pictures are dropped', () => {
  const profile = oauth.verifyIdToken(token(goodClaims({ name: '', picture: 'https://evil.example/a.png' })), expected)
  assert.equal(profile.name, 'sam')
  assert.equal(profile.pictureUrl, null)
})

test('ID token: rejects a wrong issuer, audience, expiry, nonce or unverified email', () => {
  const bad: Array<[string, Record<string, unknown>]> = [
    ['issuer', { iss: 'https://evil.example' }],
    ['audience', { aud: 'other.apps.googleusercontent.com' }],
    ['expiry', { exp: Math.floor(NOW / 1000) - 3600 }],
    ['nonce', { nonce: 'other' }],
    ['unverified email', { email_verified: false }],
    ['missing email', { email: undefined }]
  ]
  for (const [label, claims] of bad) {
    assert.throws(() => oauth.verifyIdToken(token(goodClaims(claims)), expected), Error, label)
  }
})

test('ID token: rejects malformed tokens', () => {
  for (const value of ['', 'abc', 'a.b', 'a.b.c', 'a..c', `a.${Buffer.from('[1]').toString('base64url')}.c`]) {
    assert.throws(() => oauth.verifyIdToken(value, expected), Error, value)
  }
})

test('profile pictures are limited to https Google hosts', () => {
  assert.equal(oauth.sanitizePictureUrl('https://lh3.googleusercontent.com/x'), 'https://lh3.googleusercontent.com/x')
  for (const value of [
    'http://lh3.googleusercontent.com/x',
    'https://googleusercontent.com.evil.example/x',
    'https://user@lh3.googleusercontent.com/x',
    'https://lh3.googleusercontent.com:8443/x',
    'javascript:alert(1)',
    '',
    null,
    42
  ]) {
    assert.equal(oauth.sanitizePictureUrl(value), null, String(value))
  }
})

test('the browser page after sign-in is plain, static HTML', () => {
  assert.match(oauth.callbackPage('done'), /Return to VELO/)
  assert.match(oauth.callbackPage('failed'), /did not finish/)
  assert.doesNotMatch(oauth.callbackPage('done'), /<script/i)
})
