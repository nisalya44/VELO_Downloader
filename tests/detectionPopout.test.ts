import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { detectionPopoutHash, parseDetectionPopoutHash } from '../src/shared/detection.ts'
import {
  computePopoutBounds,
  POPOUT_HEIGHT,
  POPOUT_MIN_HEIGHT,
  POPOUT_MIN_WIDTH,
  POPOUT_WIDTH
  // @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
} from '../src/main/window/detectionPopoutBounds.ts'

const screen = { x: 0, y: 0, width: 1920, height: 1040 }

test('detection hash round-trips every mode and rejects anything else', () => {
  for (const mode of ['video', 'audio', 'image'] as const) {
    assert.equal(parseDetectionPopoutHash(detectionPopoutHash(mode)), mode)
  }
  assert.equal(parseDetectionPopoutHash(''), null)
  assert.equal(parseDetectionPopoutHash('#velo-menu'), null)
  assert.equal(parseDetectionPopoutHash('#velo-detection='), null)
  assert.equal(parseDetectionPopoutHash('#velo-detection=<script>'), null)
})

test('popout opens smaller than the VELO window, near its right edge', () => {
  const parent = { x: 100, y: 50, width: 1360, height: 860 }
  const box = computePopoutBounds(parent, screen)

  assert.equal(box.width, POPOUT_WIDTH)
  assert.equal(box.height, POPOUT_HEIGHT)
  assert.ok(box.width < parent.width && box.height < parent.height)
  assert.ok(box.x + box.width <= parent.x + parent.width)
  assert.ok(box.x > parent.x)
})

test('popout shrinks to stay shorter than a small VELO window', () => {
  const parent = { x: 0, y: 0, width: 960, height: 600 }
  const box = computePopoutBounds(parent, screen)

  assert.ok(box.height < parent.height)
  assert.ok(box.height >= POPOUT_MIN_HEIGHT)
  assert.ok(box.width >= POPOUT_MIN_WIDTH)
})

test('popout is kept inside the screen work area', () => {
  const parent = { x: 1700, y: 900, width: 1360, height: 860 }
  const box = computePopoutBounds(parent, screen)

  assert.ok(box.x >= screen.x && box.x + box.width <= screen.x + screen.width)
  assert.ok(box.y >= screen.y && box.y + box.height <= screen.y + screen.height)
})
