import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { CONCURRENCY_MAX, CONCURRENCY_MIN, clampConcurrency, parseHomePage } from '../src/renderer/src/lib/validation.ts'

test('parseHomePage accepts http and https and normalises the address', () => {
  assert.deepEqual(parseHomePage('https://example.com'), { ok: true, value: 'https://example.com/' })
  assert.deepEqual(parseHomePage('  http://example.com/a?b=1  '), { ok: true, value: 'http://example.com/a?b=1' })
})

test('parseHomePage rejects anything else with a reason', () => {
  for (const bad of [
    '',
    '   ',
    'example.com',
    'javascript:alert(1)',
    'file:///C:/Windows/win.ini',
    'ftp://example.com',
    'data:text/html,hi',
    'https://user:pw@example.com'
  ]) {
    const result = parseHomePage(bad)
    assert.equal(result.ok, false, bad)
    if (!result.ok) assert.ok(result.reason.length > 0, bad)
  }
})

test('clampConcurrency stays inside the supported range', () => {
  assert.equal(clampConcurrency(3), 3)
  assert.equal(clampConcurrency(0), CONCURRENCY_MIN)
  assert.equal(clampConcurrency(-5), CONCURRENCY_MIN)
  assert.equal(clampConcurrency(99), CONCURRENCY_MAX)
  assert.equal(clampConcurrency(2.6), 3)
  assert.equal(clampConcurrency(Number.NaN), CONCURRENCY_MIN)
  assert.equal(clampConcurrency(Number.POSITIVE_INFINITY), CONCURRENCY_MIN)
})