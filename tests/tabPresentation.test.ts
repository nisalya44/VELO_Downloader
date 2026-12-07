import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PENDING_FOCUS_TTL_MS,
  describeTab,
  resolvePendingFocus,
  rovingTabId,
  scrollOffsetToReveal,
  tabIdForKey,
  wheelScrollAmount
  // @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
} from '../src/renderer/src/lib/tabPresentation.ts'

const tab = (extra: Record<string, unknown> = {}) => ({ title: 'Example Domain', url: 'https://example.com/', loading: false, crashed: false, ...extra })

// ---- describeTab

test('describeTab: an idle tab shows its title, with the address in the tooltip', () => {
  assert.deepEqual(describeTab(tab()), {
    indicator: 'idle',
    tooltip: 'Example Domain\nhttps://example.com/',
    label: 'Example Domain'
  })
})

test('describeTab: loading and crashed states change the indicator and the accessible name', () => {
  assert.equal(describeTab(tab({ loading: true })).indicator, 'loading')
  assert.equal(describeTab(tab({ loading: true })).label, 'Example Domain (loading)')
  assert.equal(describeTab(tab({ crashed: true })).indicator, 'crashed')
  assert.equal(describeTab(tab({ crashed: true })).label, 'Example Domain (page crashed)')
})

test('describeTab: a crash takes priority over loading', () => {
  const result = describeTab(tab({ loading: true, crashed: true }))
  assert.equal(result.indicator, 'crashed')
  assert.equal(result.label, 'Example Domain (page crashed)')
})

test('describeTab: a new tab has no address line, and a blank title falls back to New Tab', () => {
  assert.equal(describeTab(tab({ title: 'New Tab', url: '' })).tooltip, 'New Tab')
  assert.equal(describeTab(tab({ title: '   ', url: '' })).label, 'New Tab')
  assert.equal(describeTab(tab({ title: '', url: 'https://a.example/' })).tooltip, 'New Tab\nhttps://a.example/')
})

test('describeTab: very long addresses are shortened in the tooltip only', () => {
  const url = 'https://example.com/' + 'a'.repeat(500)
  const tooltip = describeTab(tab({ url })).tooltip
  assert.ok(tooltip.endsWith('...'))
  assert.ok(tooltip.length < 260)
})

// ---- rovingTabId

test('rovingTabId: the active tab is the tab stop, otherwise the first tab', () => {
  assert.equal(rovingTabId(['a', 'b', 'c'], 'b'), 'b')
  assert.equal(rovingTabId(['a', 'b', 'c'], null), 'a')
  assert.equal(rovingTabId(['a', 'b', 'c'], 'gone'), 'a')
  assert.equal(rovingTabId([], 'a'), null)
})

// ---- tabIdForKey

test('tabIdForKey: arrows move one tab and never wrap', () => {
  const ids = ['a', 'b', 'c']
  assert.equal(tabIdForKey(ids, 'b', 'ArrowRight'), 'c')
  assert.equal(tabIdForKey(ids, 'b', 'ArrowLeft'), 'a')
  assert.equal(tabIdForKey(ids, 'c', 'ArrowRight'), null)
  assert.equal(tabIdForKey(ids, 'a', 'ArrowLeft'), null)
})

test('tabIdForKey: Home and End jump to the ends, and return null when already there', () => {
  const ids = ['a', 'b', 'c']
  assert.equal(tabIdForKey(ids, 'b', 'Home'), 'a')
  assert.equal(tabIdForKey(ids, 'b', 'End'), 'c')
  assert.equal(tabIdForKey(ids, 'a', 'Home'), null)
  assert.equal(tabIdForKey(ids, 'c', 'End'), null)
})

test('tabIdForKey: ignores other keys, empty lists and single tabs; unknown current starts from an end', () => {
  assert.equal(tabIdForKey(['a', 'b'], 'a', 'Delete'), null)
  assert.equal(tabIdForKey(['a', 'b'], 'a', 'Enter'), null)
  assert.equal(tabIdForKey([], 'a', 'ArrowRight'), null)
  assert.equal(tabIdForKey(['only'], 'only', 'ArrowRight'), null)
  assert.equal(tabIdForKey(['a', 'b', 'c'], 'gone', 'ArrowRight'), 'a')
  assert.equal(tabIdForKey(['a', 'b', 'c'], null, 'ArrowLeft'), 'c')
})

// ---- resolvePendingFocus (focus after Delete closes a tab)

test('resolvePendingFocus: nothing pending means nothing to do', () => {
  assert.deepEqual(resolvePendingFocus(null, ['a'], 'a', 1000), { focusTabId: null, clear: false })
})

test('resolvePendingFocus: waits while the closed tab is still in the snapshot', () => {
  const pending = { closedTabId: 'b', requestedAt: 1000 }
  assert.deepEqual(resolvePendingFocus(pending, ['a', 'b', 'c'], 'b', 1100), { focusTabId: null, clear: false })
})

test('resolvePendingFocus: focuses the tab that is active in the next snapshot', () => {
  const pending = { closedTabId: 'b', requestedAt: 1000 }
  assert.deepEqual(resolvePendingFocus(pending, ['a', 'c'], 'c', 1100), { focusTabId: 'c', clear: true })
  // Closing the last tab in the strip activates its left neighbour.
  assert.deepEqual(resolvePendingFocus({ closedTabId: 'c', requestedAt: 1000 }, ['a', 'b'], 'b', 1100), { focusTabId: 'b', clear: true })
})

test('resolvePendingFocus: closing the final tab focuses the fresh replacement tab', () => {
  const pending = { closedTabId: 'only', requestedAt: 1000 }
  assert.deepEqual(resolvePendingFocus(pending, ['fresh-uuid'], 'fresh-uuid', 1100), { focusTabId: 'fresh-uuid', clear: true })
})

test('resolvePendingFocus: a snapshot without a usable active tab keeps waiting', () => {
  const pending = { closedTabId: 'b', requestedAt: 1000 }
  assert.deepEqual(resolvePendingFocus(pending, ['a'], null, 1100), { focusTabId: null, clear: false })
  assert.deepEqual(resolvePendingFocus(pending, ['a'], 'not-in-list', 1100), { focusTabId: null, clear: false })
})

test('resolvePendingFocus: a request that never gets an answer expires instead of stealing focus later', () => {
  const pending = { closedTabId: 'b', requestedAt: 1000 }
  assert.deepEqual(resolvePendingFocus(pending, ['a', 'b'], 'a', 1000 + PENDING_FOCUS_TTL_MS + 1), { focusTabId: null, clear: true })
  assert.deepEqual(resolvePendingFocus(pending, ['a'], 'a', 1000 + PENDING_FOCUS_TTL_MS + 1), { focusTabId: null, clear: true })
  assert.deepEqual(resolvePendingFocus(pending, ['a'], 'a', 1000 + PENDING_FOCUS_TTL_MS), { focusTabId: 'a', clear: true })
})

// ---- scrollOffsetToReveal

test('scrollOffsetToReveal: nothing to do when the tab is already fully visible', () => {
  assert.equal(scrollOffsetToReveal(100, 80, 0, 400), null)
  assert.equal(scrollOffsetToReveal(0, 80, 0, 400), null)
  assert.equal(scrollOffsetToReveal(320, 80, 0, 400), null)
})

test('scrollOffsetToReveal: scrolls left or right just enough', () => {
  assert.equal(scrollOffsetToReveal(40, 80, 100, 400), 40)
  assert.equal(scrollOffsetToReveal(500, 80, 100, 400), 180)
})

test('scrollOffsetToReveal: a tab wider than the strip is aligned to the left edge', () => {
  assert.equal(scrollOffsetToReveal(300, 500, 0, 400), 300)
  assert.equal(scrollOffsetToReveal(300, 500, 300, 400), null)
})

// ---- wheelScrollAmount

test('wheelScrollAmount: does nothing when the strip does not overflow', () => {
  assert.equal(wheelScrollAmount({ deltaX: 0, deltaY: 100, deltaMode: 0 }, 400, 400), 0)
  assert.equal(wheelScrollAmount({ deltaX: 0, deltaY: 100, deltaMode: 0 }, 300, 400), 0)
})

test('wheelScrollAmount: a vertical wheel scrolls sideways, and the stronger axis wins', () => {
  assert.equal(wheelScrollAmount({ deltaX: 0, deltaY: 100, deltaMode: 0 }, 2000, 400), 100)
  assert.equal(wheelScrollAmount({ deltaX: 0, deltaY: -100, deltaMode: 0 }, 2000, 400), -100)
  assert.equal(wheelScrollAmount({ deltaX: 60, deltaY: 10, deltaMode: 0 }, 2000, 400), 60)
  assert.equal(wheelScrollAmount({ deltaX: 10, deltaY: 60, deltaMode: 0 }, 2000, 400), 60)
})

test('wheelScrollAmount: line and page modes are converted to pixels', () => {
  assert.equal(wheelScrollAmount({ deltaX: 0, deltaY: 3, deltaMode: 1 }, 2000, 400), 48)
  assert.equal(wheelScrollAmount({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 2000, 400), 400)
})

test('wheelScrollAmount: no movement or invalid numbers scroll nothing', () => {
  assert.equal(wheelScrollAmount({ deltaX: 0, deltaY: 0, deltaMode: 0 }, 2000, 400), 0)
  assert.equal(wheelScrollAmount({ deltaX: Number.NaN, deltaY: Number.NaN, deltaMode: 0 }, 2000, 400), 0)
  assert.equal(wheelScrollAmount({ deltaX: 0, deltaY: Number.POSITIVE_INFINITY, deltaMode: 0 }, 2000, 400), 0)
})