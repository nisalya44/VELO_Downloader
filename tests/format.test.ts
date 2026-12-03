import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { formatBytes, formatEta, formatSpeed, progressPercent } from '../src/renderer/src/lib/format.ts'
// @ts-ignore -- same reason
import { matchesFilter } from '../src/shared/downloads.ts'

const DASH = '\u2014'

test('formatBytes: unknown and invalid values are never invented', () => {
  assert.equal(formatBytes(null), 'Unknown')
  assert.equal(formatBytes(-1), 'Unknown')
  assert.equal(formatBytes(Number.NaN), 'Unknown')
})

test('formatBytes: scales units and digits', () => {
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(1023), '1023 B')
  assert.equal(formatBytes(1024), '1.00 KB')
  assert.equal(formatBytes(1536), '1.50 KB')
  assert.equal(formatBytes(10 * 1024 * 1024), '10.0 MB')
  assert.equal(formatBytes(150 * 1024 * 1024), '150 MB')
  assert.equal(formatBytes(1024 ** 3), '1.00 GB')
})

test('formatSpeed and formatEta', () => {
  assert.equal(formatSpeed(null), DASH)
  assert.equal(formatSpeed(0), DASH)
  assert.equal(formatSpeed(1024 * 1024), '1.00 MB/s')
  assert.equal(formatEta(null), DASH)
  assert.equal(formatEta(Number.POSITIVE_INFINITY), DASH)
  assert.equal(formatEta(0), '0s')
  assert.equal(formatEta(45), '45s')
  assert.equal(formatEta(125), '2m 5s')
  assert.equal(formatEta(3725), '1h 2m')
})

test('progressPercent', () => {
  assert.equal(progressPercent(50, 100), 50)
  assert.equal(progressPercent(1, null), null)
  assert.equal(progressPercent(5, 0), null)
  assert.equal(progressPercent(200, 100), 100)
  assert.equal(progressPercent(-5, 100), 0)
})

test('matchesFilter groups statuses correctly', () => {
  assert.equal(matchesFilter('downloading', 'active'), true)
  assert.equal(matchesFilter('merging', 'active'), true)
  assert.equal(matchesFilter('queued', 'active'), false)
  assert.equal(matchesFilter('cancelled', 'failed'), true)
  assert.equal(matchesFilter('failed', 'failed'), true)
  assert.equal(matchesFilter('completed', 'all'), true)
  assert.equal(matchesFilter('paused', 'completed'), false)
})