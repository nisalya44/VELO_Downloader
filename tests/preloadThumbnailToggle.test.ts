import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The preload bridge copies the download request field by field. A field it forgets is silently dropped,
// and the main process then falls back to its default: that is how "Merge thumbnail" once ignored being unticked.
test('the preload bridge forwards the Merge thumbnail choice to the main process', () => {
  const source = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('addFromProbe')
  assert.ok(start >= 0, 'addFromProbe is defined in the preload bridge')
  const block = source.slice(start, source.indexOf('})', start))
  for (const field of ['probeId', 'optionId', 'captionIds', 'entryIds', 'embedThumbnail']) {
    assert.match(block, new RegExp(`${field}: input\\.${field}`), `${field} is forwarded`)
  }
})
