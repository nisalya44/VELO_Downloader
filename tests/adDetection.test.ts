import assert from 'node:assert/strict'
import test from 'node:test'

import { isAdUrl, isBannerAd } from '../src/main/detection/adDetection.ts'
import { audioMediaCandidates, detectedMediaCandidates } from '../src/main/extractor/embeddedPlayers.ts'
import { parsePageImages } from '../src/main/images/pageImages.ts'
import { MediaDetectionCoordinator } from '../src/main/media/MediaDetectionCoordinator.ts'

test('recognizes ad servers and addresses that name an ad', () => {
  for (const url of [
    'https://ad.doubleclick.net/video.mp4',
    'https://s0.2mdn.net/a/b.mp4',
    'https://ads.example.com/clip.mp4',
    'https://cdn.example.com/ads/clip.mp4',
    'https://cdn.example.com/media/summer-preroll.mp4',
    'https://cdn.example.com/img/banner_ad_01.jpg'
  ]) assert.equal(isAdUrl(url), true, url)
})

test('does not mistake ordinary addresses for ads', () => {
  for (const url of [
    'https://example.com/uploads/movie.mp4',
    'https://example.com/downloads/roads/song.mp3',
    'https://example.com/media/adventure.mp4',
    'https://adobe.example.com/shadow.jpg',
    'https://notdoubleclick.network/a.mp4',
    'blob:https://example.com/1234',
    'not a url'
  ]) assert.equal(isAdUrl(url), false, url)
})

test('a banner needs both a banner size and a link to another site', () => {
  const page = 'https://news.example.com/story'
  assert.equal(isBannerAd(728, 90, 'https://shop.other.net/', page), true)
  assert.equal(isBannerAd(728, 90, 'https://www.example.com/', page), false)
  assert.equal(isBannerAd(1200, 800, 'https://shop.other.net/', page), false)
  assert.equal(isBannerAd(728, 90, null, page), false)
})

test('media candidates are marked by address or by the ad box around them', () => {
  const coordinator = new MediaDetectionCoordinator()
  coordinator.registerTab('t1')
  const add = (url: string, adContext = false) =>
    coordinator.addCandidate('t1', 0, { url, kind: 'video', source: 'html5', adContext })
  add('https://example.com/movie.mp4')
  add('https://ads.example.net/spot.mp4')
  add('https://example.com/promo.mp4', true)
  add('blob:https://example.com/abc', true)
  assert.deepEqual(coordinator.getSnapshot('t1')?.candidates.map((c) => c.isAd === true), [false, true, true, false])
})

test('a YouTube ad and the video after it stay apart on the same player', () => {
  const coordinator = new MediaDetectionCoordinator()
  coordinator.registerTab('t1')
  const url = 'blob:https://www.youtube.com/abc'
  const see = (durationSeconds: number, adPlaying: boolean) =>
    coordinator.addCandidate('t1', 0, { url, kind: 'video', source: 'html5', durationSeconds, adPlaying })
  const seen = () => coordinator.getSnapshot('t1')?.candidates.map((c) => [c.durationSeconds, c.isAd === true])
  see(14, false) // inspected just before the player marked the ad
  see(14, true)
  assert.deepEqual(seen(), [[14, true]])
  see(607, false)
  assert.deepEqual(seen(), [[14, true], [607, false]])
  assert.equal(coordinator.longestDurationForMainProcess('t1'), 607)
})

test('ads never push real media out of the scan list', () => {
  const item = (url: string, isAd: boolean) => ({ url, source: 'network', container: 'mp4', durationSeconds: 30, kind: 'video', isAd })
  const items = [1, 2, 3, 4, 5].map((n) => item(`https://ads.example.net/${n}.mp4`, true))
  items.push(item('https://example.com/movie.mp4', false))
  const video = detectedMediaCandidates(items, 'https://example.com/')
  assert.ok(video.some((c) => c.url.endsWith('movie.mp4') && c.isAd !== true))
  assert.equal(video.filter((c) => c.isAd).length, 3)
  assert.equal(audioMediaCandidates(items, 'https://example.com/')[0]?.url, 'https://example.com/movie.mp4')
})

test('pictures are marked from the ad box, the picture address or the link', () => {
  const image = (url: string, extra: object = {}) => ({ url, width: 600, height: 400, alt: '', source: 'img', variants: [], ...extra })
  const parsed = parsePageImages(
    [
      image('https://example.com/photo.jpg'),
      image('https://example.com/boxed.jpg', { ad: true }),
      image('https://example.com/clickme.jpg', { link: 'https://ad.doubleclick.net/click' })
    ],
    10,
    'https://example.com/'
  )
  assert.deepEqual(parsed.map((p) => p.isAd === true), [false, true, true])
})
