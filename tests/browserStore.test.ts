import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { findActiveTab, useTabsStore } from '../src/renderer/src/stores/tabsStore.ts'

function tab(id: string, title = 'New Tab', extra: Record<string, unknown> = {}) {
  return { id, title, url: '', faviconUrl: null, hasPage: false, loading: false, canGoBack: false, canGoForward: false, crashed: false, ...extra }
}

function reset(): void {
  useTabsStore.setState({ status: 'connecting', tabs: [], activeTabId: null, fullscreen: false })
}

test('starts empty and waiting for the first snapshot', () => {
  reset()
  const state = useTabsStore.getState()
  assert.equal(state.status, 'connecting')
  assert.deepEqual(state.tabs, [])
  assert.equal(state.activeTabId, null)
  assert.equal(state.fullscreen, false)
})

test('the store only mirrors: it has no actions that create, close or switch tabs', () => {
  const keys = Object.keys(useTabsStore.getState()).sort()
  assert.deepEqual(keys, ['activeTabId', 'applyState', 'fullscreen', 'markUnavailable', 'status', 'tabs'])
})

test('applyState mirrors the snapshot exactly, with the main process\'s own ids', () => {
  reset()
  const id = '3f2b8c1e-9d4a-4e0b-8f7a-1c2d3e4f5a6b'
  useTabsStore.getState().applyState({ tabs: [tab(id, 'Example Domain', { url: 'https://example.com/', hasPage: true })], activeTabId: id, fullscreen: false })
  const state = useTabsStore.getState()
  assert.equal(state.status, 'ready')
  assert.equal(state.tabs.length, 1)
  assert.equal(state.tabs[0].id, id)
  assert.equal(state.tabs[0].title, 'Example Domain')
  assert.equal(state.activeTabId, id)
})

test('applyState mirrors favicon URLs independently for each tab', () => {
  reset()

  useTabsStore.getState().applyState({
    tabs: [
      tab('youtube', 'YouTube', {
        url: 'https://www.youtube.com/',
        hasPage: true,
        faviconUrl: 'https://www.youtube.com/favicon.ico'
      }),
      tab('example', 'Example Domain', {
        url: 'https://example.com/',
        hasPage: true
      })
    ],
    activeTabId: 'youtube',
    fullscreen: false
  })

  const tabs = useTabsStore.getState().tabs

  assert.equal(tabs[0].faviconUrl, 'https://www.youtube.com/favicon.ico')
  assert.equal(tabs[1].faviconUrl, null)

  useTabsStore.getState().applyState({
    tabs: [
      tab('youtube', 'YouTube', {
        url: 'https://www.youtube.com/',
        hasPage: true
      })
    ],
    activeTabId: 'youtube',
    fullscreen: false
  })

  assert.equal(useTabsStore.getState().tabs[0].faviconUrl, null)
})

test('applyState preserves renderer crash state for recovery UI', () => {
  reset()
  useTabsStore.getState().applyState({
    tabs: [
      tab('crashed', 'Example Domain', { hasPage: true, crashed: true }),
      tab('healthy', 'Another Page', { hasPage: true })
    ],
    activeTabId: 'crashed',
    fullscreen: false
  })
  const tabs = useTabsStore.getState().tabs
  assert.equal(tabs[0].crashed, true)
  assert.equal(tabs[1].crashed, false)
})

test('every snapshot replaces the previous one (closed tabs disappear, closing the last tab shows its replacement)', () => {
  reset()
  const { applyState } = useTabsStore.getState()
  applyState({ tabs: [tab('a'), tab('b')], activeTabId: 'b', fullscreen: false })
  applyState({ tabs: [tab('a')], activeTabId: 'a', fullscreen: false })
  assert.deepEqual(useTabsStore.getState().tabs.map((t: { id: string }) => t.id), ['a'])
  applyState({ tabs: [tab('fresh')], activeTabId: 'fresh', fullscreen: false })
  const state = useTabsStore.getState()
  assert.deepEqual(state.tabs.map((t: { id: string }) => t.id), ['fresh'])
  assert.equal(state.activeTabId, 'fresh')
})

test('fullscreen and the full 30-tab list are mirrored', () => {
  reset()
  const tabs = Array.from({ length: 30 }, (_, index) => tab(`tab-${index}`))
  useTabsStore.getState().applyState({ tabs, activeTabId: 'tab-29', fullscreen: true })
  const state = useTabsStore.getState()
  assert.equal(state.tabs.length, 30)
  assert.equal(state.fullscreen, true)
  assert.equal(state.activeTabId, 'tab-29')
})

test('markUnavailable only changes the status', () => {
  reset()
  useTabsStore.getState().markUnavailable()
  const state = useTabsStore.getState()
  assert.equal(state.status, 'unavailable')
  assert.deepEqual(state.tabs, [])
})

test('findActiveTab handles missing and unknown ids', () => {
  const tabs = [tab('a', 'Alpha'), tab('b', 'Beta')]
  assert.equal(findActiveTab(tabs, 'b')?.title, 'Beta')
  assert.equal(findActiveTab(tabs, null), null)
  assert.equal(findActiveTab(tabs, 'zzz'), null)
  assert.equal(findActiveTab([], 'a'), null)
})