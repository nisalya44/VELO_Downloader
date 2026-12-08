import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { checkNavigationUrl, resolveAddressInput } from './UrlPolicy.ts'

test('accepts http and https URLs', () => {
  assert.deepEqual(checkNavigationUrl('https://example.com'), { ok: true, url: 'https://example.com/' })
  assert.deepEqual(checkNavigationUrl('http://example.com/a?b=1#c'), {
    ok: true,
    url: 'http://example.com/a?b=1#c'
  })
})

test('rejects non-http protocols', () => {
  for (const bad of ['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'ftp://example.com', 'gopher://x.y']) {
    assert.equal(checkNavigationUrl(bad).ok, false, bad)
  }
})

test('rejects credentials in URLs and garbage input', () => {
  assert.equal(checkNavigationUrl('https://user:pw@example.com').ok, false)
  assert.equal(checkNavigationUrl('not a url').ok, false)
})

test('address bar: bare domains become https navigations', () => {
  assert.deepEqual(resolveAddressInput('example.com'), { kind: 'navigate', url: 'https://example.com/' })
  assert.deepEqual(resolveAddressInput('  example.com/path?q=1 '), {
    kind: 'navigate',
    url: 'https://example.com/path?q=1'
  })
  assert.deepEqual(resolveAddressInput('localhost:3000'), { kind: 'navigate', url: 'https://localhost:3000/' })
})

test('address bar: free text becomes a search', () => {
  assert.deepEqual(resolveAddressInput('hello world'), {
    kind: 'search',
    url: 'https://www.google.com/search?q=hello%20world'
  })
  assert.equal(resolveAddressInput('cats').kind, 'search')
})

test('address bar: dangerous schemes are blocked, in any letter case', () => {
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'file:///C:/x', 'data:text/html,<h1>x</h1>', 'about:blank', 'gopher://x.y', '']) {
    assert.equal(resolveAddressInput(bad).kind, 'blocked', bad)
  }
})