import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  formatMediaDuration,
  formatMediaResolution
} from '../src/renderer/src/lib/mediaPresentation.ts'

test('duration returns Unknown for missing and invalid values', () => {
  assert.equal(formatMediaDuration(null), 'Unknown')
  assert.equal(formatMediaDuration(Number.NaN), 'Unknown')
  assert.equal(formatMediaDuration(Number.POSITIVE_INFINITY), 'Unknown')
  assert.equal(formatMediaDuration(-1), 'Unknown')
})

test('duration formats seconds and minutes', () => {
  assert.equal(formatMediaDuration(0), '0:00')
  assert.equal(formatMediaDuration(9), '0:09')
  assert.equal(formatMediaDuration(65.8), '1:05')
  assert.equal(formatMediaDuration(3599), '59:59')
})

test('duration includes hours when necessary', () => {
  assert.equal(formatMediaDuration(3600), '1:00:00')
  assert.equal(formatMediaDuration(3661), '1:01:01')
})

test('video resolution uses actual dimensions', () => {
  assert.equal(
    formatMediaResolution('video', 1920, 1080),
    '1920 × 1080'
  )
})

test('missing or invalid video dimensions remain unknown', () => {
  assert.equal(formatMediaResolution('video', null, 1080), 'Unknown')
  assert.equal(formatMediaResolution('video', 0, 1080), 'Unknown')
  assert.equal(formatMediaResolution('video', 1920, Number.NaN), 'Unknown')
})

test('audio and unknown media kinds do not display video resolution', () => {
  assert.equal(formatMediaResolution('audio', null, null), null)
  assert.equal(formatMediaResolution('unknown', null, null), null)
})