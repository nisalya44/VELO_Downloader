import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { bestCover, imageFormatOf, readCover, readThumbnailOnly, thumbnailLabel, thumbnailOptions, withCover, withThumbnailOnly } from '../src/main/extractor/thumbnails.ts'
// @ts-ignore
import { buildCoverArguments } from '../src/main/downloads/createCoverExecutor.ts'
// @ts-ignore
import { splitReferer, withReferer } from '../src/main/extractor/ytdlp.ts'

const raw = {
  thumbnails: [
    { url: 'https://i.example/small.jpg', width: 120, height: 90 },
    { url: 'https://i.example/max.webp', width: 1280, height: 720 },
    { url: 'https://i.example/max.jpg', width: 1280, height: 720 },
    { url: 'https://i.example/page.html', width: 10, height: 10 },
    { url: 'javascript:alert(1)', width: 5, height: 5 }
  ]
}

test('lists real picture sizes, largest first, skipping non-pictures', () => {
  const options = thumbnailOptions(raw)
  assert.deepEqual(options.map(thumbnailLabel), ['1280x720 (WEBP)', '1280x720 (JPG)', '120x90 (JPG)'])
})

test('the cover prefers a JPEG/PNG over WebP', () => {
  assert.equal(bestCover(thumbnailOptions({ thumbnails: [raw.thumbnails[1], raw.thumbnails[2]] }))?.format, 'jpg')
})

test('the picture choice travels in the URL beside the Referer', () => {
  const [big] = thumbnailOptions(raw)
  const cover = withCover(withReferer('https://v.example/watch?v=1', 'https://site.example/'), big!)
  assert.equal(readCover(cover), big!.url)
  assert.deepEqual(splitReferer(cover), { url: 'https://v.example/watch?v=1', referer: 'https://site.example/' })
  assert.equal(readThumbnailOnly(withThumbnailOnly('https://v.example/a', big!)), big!.url)
  assert.equal(readThumbnailOnly(cover), null)
})

test('recognises picture formats by their bytes', () => {
  assert.equal(imageFormatOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), 'jpg')
  assert.equal(imageFormatOf(Buffer.from('<html>not a picture</html>')), null)
})

test('FFmpeg marks the picture as cover art, not as a second video', () => {
  const mp4 = buildCoverArguments({ media: 'a.mp4', cover: 'c.jpg', output: 'o.mp4', extension: '.mp4' })
  assert.ok(mp4.join(' ').includes('-disposition:v:1 attached_pic'))
  assert.ok(buildCoverArguments({ media: 'a.m4a', cover: 'c.jpg', output: 'o.m4a', extension: '.m4a' }).join(' ').includes('-disposition:v:0 attached_pic'))
  assert.ok(buildCoverArguments({ media: 'a.mp3', cover: 'c.jpg', output: 'o.mp3', extension: '.mp3' }).includes('-id3v2_version'))
})

test('pictures from addresses with no file extension are kept (YouTube Music), web pages are not', () => {
  const options = thumbnailOptions({
    thumbnails: [
      { url: 'https://lh3.googleusercontent.com/AbCdEf=w544-h544-l90-rj', width: 544, height: 544 },
      { url: 'https://i.example/page.html', width: 800, height: 800 },
      { url: 'https://i.example/sb/storyboard3_L0/M0.jpg', width: 160, height: 90 }
    ]
  })
  assert.deepEqual(options.map(thumbnailLabel), ['544x544 (JPG)'])
  assert.ok(bestCover(options) !== null)
})
