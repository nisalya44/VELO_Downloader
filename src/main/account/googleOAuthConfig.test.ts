import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { loadGoogleOAuthConfig, makeGoogleOAuthConfig, parseGoogleOAuthConfig } from './googleOAuthConfig.ts'

const ID = '123456789-abcdef_ghi.apps.googleusercontent.com'

test('accepts a Google client ID with or without a secret', () => {
  assert.deepEqual(makeGoogleOAuthConfig(ID, 'GOCSPX-secret'), { clientId: ID, clientSecret: 'GOCSPX-secret' })
  assert.deepEqual(makeGoogleOAuthConfig(ID, undefined), { clientId: ID, clientSecret: null })
  assert.deepEqual(makeGoogleOAuthConfig(`  ${ID}  `, '  '), { clientId: ID, clientSecret: null })
})

test('refuses placeholders and malformed client IDs', () => {
  for (const value of ['YOUR_CLIENT_ID', '', '123.apps.google.com', 'abc.apps.googleusercontent.com', null, 7]) {
    assert.equal(makeGoogleOAuthConfig(value, 'x'), null, String(value))
  }
})

test('reads VELO\'s own file format and the JSON Google lets you download', () => {
  assert.deepEqual(parseGoogleOAuthConfig({ clientId: ID, clientSecret: 's' }), { clientId: ID, clientSecret: 's' })
  assert.deepEqual(parseGoogleOAuthConfig({ installed: { client_id: ID, client_secret: 's2' } }), {
    clientId: ID,
    clientSecret: 's2'
  })
  assert.equal(parseGoogleOAuthConfig([]), null)
  assert.equal(parseGoogleOAuthConfig(null), null)
})

test('environment variables win over files', () => {
  const config = loadGoogleOAuthConfig({
    env: { VELO_GOOGLE_CLIENT_ID: ID, VELO_GOOGLE_CLIENT_SECRET: 'from-env' },
    files: ['a.json'],
    readFile: () => JSON.stringify({ clientId: '999-zzz.apps.googleusercontent.com' })
  })
  assert.deepEqual(config, { clientId: ID, clientSecret: 'from-env' })
})

test('the first valid file wins, and unreadable or invalid files are skipped', () => {
  const files: Record<string, string> = {
    'missing.json': '',
    'broken.json': '{not json',
    'placeholder.json': JSON.stringify({ clientId: 'YOUR_CLIENT_ID' }),
    'good.json': JSON.stringify({ clientId: ID, clientSecret: 'file-secret' })
  }
  const config = loadGoogleOAuthConfig({
    env: {},
    files: Object.keys(files),
    readFile: (path) => {
      if (path === 'missing.json') throw new Error('ENOENT')
      return files[path] as string
    }
  })
  assert.deepEqual(config, { clientId: ID, clientSecret: 'file-secret' })
})

test('returns null when nothing valid is set up', () => {
  assert.equal(loadGoogleOAuthConfig({ env: {}, files: ['x.json'], readFile: () => { throw new Error('ENOENT') } }), null)
})
