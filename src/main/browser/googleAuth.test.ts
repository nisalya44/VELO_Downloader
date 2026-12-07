import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { getGoogleAuthenticationUrl, isGoogleAccountsHost } from './googleAuth.ts'

test('accepts HTTPS URLs on the exact Google Accounts host', () => {
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=sample'

  assert.equal(getGoogleAuthenticationUrl(url), url)
})

test('normalizes hostname casing and the standard HTTPS port', () => {
  assert.equal(
    getGoogleAuthenticationUrl('https://ACCOUNTS.GOOGLE.COM:443/signin/v2/identifier'),
    'https://accounts.google.com/signin/v2/identifier'
  )
})

test('rejects HTTP authentication URLs', () => {
  assert.equal(getGoogleAuthenticationUrl('http://accounts.google.com/signin'), null)
})

test('rejects deceptive hosts', () => {
  const invalid = [
    'https://google.com/',
    'https://account.google.com/',
    'https://accounts.youtube.com/',
    'https://sub.accounts.google.com/',
    'https://accounts.google.com.evil.example/',
    'https://evilaccounts.google.com/'
  ]

  for (const url of invalid) {
    assert.equal(getGoogleAuthenticationUrl(url), null, url)
  }
})

test('rejects embedded credentials', () => {
  for (const url of [
    'https://user:password@accounts.google.com/signin',
    'https://user@accounts.google.com/signin'
  ]) {
    assert.equal(getGoogleAuthenticationUrl(url), null, url)
  }
})

test('rejects non-standard ports', () => {
  assert.equal(getGoogleAuthenticationUrl('https://accounts.google.com:8443/signin'), null)
})

test('rejects unsupported protocols and malformed URLs', () => {
  for (const url of [
    'javascript:alert(1)',
    'file:///C:/Windows/win.ini',
    'data:text/html,hello',
    'not-a-url',
    ''
  ]) {
    assert.equal(getGoogleAuthenticationUrl(url), null, url)
  }
})

test('rejects URLs longer than the Windows external-open limit', () => {
  const url = 'https://accounts.google.com/' + 'a'.repeat(2100)

  assert.equal(getGoogleAuthenticationUrl(url), null)
})

test('rejects URLs with surrounding whitespace', () => {
  assert.equal(getGoogleAuthenticationUrl(' https://accounts.google.com/signin'), null)
})

test('identifies Google Accounts hostname even when its URL is unsafe', () => {
  for (const url of [
    'http://accounts.google.com/signin',
    'https://accounts.google.com:8443/signin',
    'https://user@accounts.google.com/signin',
    'https://accounts.google.com./signin'
  ]) {
    assert.equal(isGoogleAccountsHost(url), true, url)
    assert.equal(getGoogleAuthenticationUrl(url), null, url)
  }
})

test('does not identify deceptive Google-like hosts as Google Accounts', () => {
  assert.equal(isGoogleAccountsHost('https://accounts.google.com.evil.example/'), false)
  assert.equal(isGoogleAccountsHost('https://accounts.google.com@evil.example/'), false)
})