import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { getRendererCrashTransition } from './rendererCrash.ts'

test('renderer crash stops loading and exits fullscreen only for the affected tab', () => {
  assert.deepEqual(
    getRendererCrashTransition('active', 'active'),
    { crashed: true, loading: false, exitFullscreen: true }
  )

  assert.deepEqual(
    getRendererCrashTransition('background', 'active'),
    { crashed: true, loading: false, exitFullscreen: false }
  )

  assert.deepEqual(
    getRendererCrashTransition('background', null),
    { crashed: true, loading: false, exitFullscreen: false }
  )
})