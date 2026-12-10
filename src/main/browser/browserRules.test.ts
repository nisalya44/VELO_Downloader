import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import {
  PopupThrottle,
  isAllowedFrameNavigation,
  isSameSite,
  nextActiveAfterClose,
  pinnedFirst,
  shouldOpenPopupAsTab,
  tabsToClose
  // @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
} from './browserRules.ts'

test('main frames: only plain http and https', () => {
  assert.equal(isAllowedFrameNavigation('https://example.com/a?b=1', true), true)
  assert.equal(isAllowedFrameNavigation('http://localhost:3000/', true), true)
  for (const bad of [
    'file:///C:/Windows/win.ini',
    'javascript:alert(1)',
    'ftp://example.com',
    'about:blank',
    'data:text/html,hi',
    'blob:https://example.com/abc',
    'chrome://settings',
    'view-source:https://example.com',
    'https://user:pw@example.com/',
    'not a url',
    ''
  ]) {
    assert.equal(isAllowedFrameNavigation(bad, true), false, bad)
  }
})

test('sub-frames: web pages plus harmless internal schemes, never local files or scripts', () => {
  for (const ok of ['https://ads.example.com/x', 'about:blank', 'about:srcdoc', 'blob:https://example.com/abc', 'data:text/html,hi']) {
    assert.equal(isAllowedFrameNavigation(ok, false), true, ok)
  }
  for (const bad of ['file:///C:/x', 'javascript:alert(1)', 'about:config', 'chrome://settings', 'ftp://example.com', 'garbage']) {
    assert.equal(isAllowedFrameNavigation(bad, false), false, bad)
  }
})

test('nextActiveAfterClose picks a sensible neighbour', () => {
  const ids = ['a', 'b', 'c', 'd']
  assert.equal(nextActiveAfterClose(ids, 'b', 'b'), 'c')
  assert.equal(nextActiveAfterClose(ids, 'd', 'd'), 'c')
  assert.equal(nextActiveAfterClose(ids, 'a', 'a'), 'b')
  assert.equal(nextActiveAfterClose(ids, 'a', 'c'), 'a')
  assert.equal(nextActiveAfterClose(['a'], 'a', 'a'), null)
  assert.equal(nextActiveAfterClose(ids, 'x', 'c'), 'a')
})

test('PopupThrottle allows a few popups then blocks until the window passes', () => {
  const throttle = new PopupThrottle(3, 1000)
  assert.equal(throttle.allow(0), true)
  assert.equal(throttle.allow(100), true)
  assert.equal(throttle.allow(200), true)
  assert.equal(throttle.allow(300), false)
  assert.equal(throttle.allow(999), false)
  assert.equal(throttle.allow(1000), true)
})

test('isSameSite compares registrable domains', () => {
  assert.equal(isSameSite('https://cdn.example.com/a', 'https://www.example.com/'), true)
  assert.equal(isSameSite('https://a.example.co.uk/', 'https://b.example.co.uk/'), true)
  assert.equal(isSameSite('https://a.co.uk/', 'https://b.co.uk/'), false)
  assert.equal(isSameSite('https://ads.net/', 'https://example.com/'), false)
  assert.equal(isSameSite('not a url', 'https://example.com/'), false)
})

test('shouldOpenPopupAsTab only allows same-site pop-ups', () => {
  const page = 'https://ww8.123moviesfree.net/movie/x/'
  assert.equal(shouldOpenPopupAsTab('https://ww8.123moviesfree.net/other', page), true)
  assert.equal(shouldOpenPopupAsTab('https://random-ads.example/x', page), false)
  assert.equal(shouldOpenPopupAsTab('https://www.banggood.com/x', page), false)
  assert.equal(shouldOpenPopupAsTab('https://undefined/abc', page), false)
  assert.equal(shouldOpenPopupAsTab('javascript:alert(1)', page), false)
})

test('tab menu: pinned tabs move first and are not closed in bulk', () => {
  const tabs = [
    { id: 'a', pinned: false },
    { id: 'b', pinned: true },
    { id: 'c', pinned: false },
    { id: 'd', pinned: false }
  ]
  const ordered = pinnedFirst(tabs)
  assert.deepEqual(ordered.map((tab: { id: string }) => tab.id), ['b', 'a', 'c', 'd'])
  assert.deepEqual(tabsToClose(ordered, 'c', 'others'), ['a', 'd'])
  assert.deepEqual(tabsToClose(ordered, 'a', 'right'), ['c', 'd'])
  assert.deepEqual(tabsToClose(ordered, 'd', 'right'), [])
  assert.deepEqual(tabsToClose(ordered, 'missing', 'others'), [])
})
