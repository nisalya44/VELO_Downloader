import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { addressInputSchema, newTabInputSchema, tabIdSchema } from '../src/shared/schemas.ts'

test('tab ids: only the generated format is accepted', () => {
  assert.equal(tabIdSchema.safeParse('3f2b8c1e-9d4a-4e0b-8f7a-1c2d3e4f5a6b').success, true)
  for (const bad of ['', '../etc', 'a b', 'tab;drop', 'x'.repeat(65), 12, null, undefined, {}]) {
    assert.equal(tabIdSchema.safeParse(bad).success, false, String(bad))
  }
})

test('address input is a bounded string; new-tab input may be absent', () => {
  assert.equal(addressInputSchema.safeParse('example.com').success, true)
  assert.equal(addressInputSchema.safeParse('x'.repeat(2048)).success, true)
  assert.equal(addressInputSchema.safeParse('x'.repeat(2049)).success, false)
  assert.equal(addressInputSchema.safeParse(42).success, false)
  assert.equal(newTabInputSchema.safeParse(undefined).success, true)
  assert.equal(newTabInputSchema.safeParse('https://example.com').success, true)
  assert.equal(newTabInputSchema.safeParse({}).success, false)
})