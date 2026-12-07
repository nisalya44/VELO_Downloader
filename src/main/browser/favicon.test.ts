import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { selectFaviconUrl } from './favicon.ts'

test('selects an HTTPS favicon even when HTTP appears first', () => {
  assert.equal(
    selectFaviconUrl([
      'http://example.com/favicon.ico',
      'https://example.com/favicon.png'
    ]),
    'https://example.com/favicon.png'
  )
})

test('uses HTTP only when no HTTPS favicon is available', () => {
  assert.equal(
    selectFaviconUrl(['http://example.com/favicon.ico']),
    'http://example.com/favicon.ico'
  )
})

test('skips unsupported schemes and malformed URLs', () => {
  assert.equal(
    selectFaviconUrl([
      'javascript:alert(1)',
      'file:///secret/icon.png',
      'data:image/png;base64,AAAA',
      'not-a-url',
      'https://example.com/favicon.ico'
    ]),
    'https://example.com/favicon.ico'
  )
})

test('rejects URLs containing embedded credentials', () => {
  assert.equal(
    selectFaviconUrl([
      'https://user:password@example.com/favicon.ico'
    ]),
    null
  )
})

test('returns null when no usable favicon is supplied', () => {
  assert.equal(selectFaviconUrl([]), null)
})