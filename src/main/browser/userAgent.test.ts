import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { toChromiumUserAgent } from './userAgent.ts'

test('removes the Electron and app name tokens', () => {
  assert.equal(
    toChromiumUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) velo/0.1.0 Chrome/150.0.0.0 Electron/45.6.0 Safari/537.36'
    ),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'
  )
})

test('handles app names written with capitals', () => {
  assert.equal(
    toChromiumUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) VELO/1.2.3 Chrome/150.0.0.0 Electron/45.6.0 Safari/537.36'),
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'
  )
})

test('leaves a plain Chromium user agent unchanged', () => {
  const plain = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'
  assert.equal(toChromiumUserAgent(plain), plain)
})
