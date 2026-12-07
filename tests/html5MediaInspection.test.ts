import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

import {
  HTML5_MEDIA_INSPECTION_SCRIPT,
  HTML5_MEDIA_ISOLATED_WORLD_ID,
  MAX_HTML5_MEDIA_ELEMENTS,
  parseHtml5MediaInspectionResult
} from '../src/main/media/html5MediaInspection.ts'

test('executes inspection against simulated video and audio elements', () => {
  const videoSource = {
    src: 'https://media.example/video.mp4',
    getAttribute: (name: string) =>
      name === 'type' ? 'video/mp4' : null
  }

  const audioSource = {
    src: 'https://media.example/audio.mp3',
    getAttribute: (name: string) =>
      name === 'type' ? 'audio/mpeg' : null
  }

  const video = {
    tagName: 'VIDEO',
    currentSrc: 'https://media.example/video.mp4',
    src: 'https://media.example/video.mp4',
    querySelectorAll: () => [videoSource],
    duration: 125.5,
    videoWidth: 1920,
    videoHeight: 1080,
    getAttribute: (name: string) =>
      name === 'title' ? 'Fixture video' : null
  }

  const audio = {
    tagName: 'AUDIO',
    currentSrc: '',
    src: '',
    querySelectorAll: () => [audioSource],
    duration: 60,
    getAttribute: () => null
  }

  const fakeDocument = {
    title: 'Fixture page',
    querySelectorAll: (selector: string) => {
      assert.equal(selector, 'video, audio')
      return [video, audio]
    }
  }

  const rawResult = runInNewContext(
    HTML5_MEDIA_INSPECTION_SCRIPT,
    { document: fakeDocument }
  )

  const result = JSON.parse(JSON.stringify(rawResult))

  assert.equal(result.length, 2)

  assert.deepEqual(result[0], {
    url: 'https://media.example/video.mp4',
    kind: 'video',
    title: 'Fixture video',
    mimeType: 'video/mp4',
    width: 1920,
    height: 1080,
    durationSeconds: 125.5
  })

  assert.deepEqual(result[1], {
    url: 'https://media.example/audio.mp3',
    kind: 'audio',
    title: 'Fixture page',
    mimeType: 'audio/mpeg',
    width: null,
    height: null,
    durationSeconds: 60
  })
})

test('does not inspect past the HTML5 element limit when earlier elements lack sources', () => {
  const elements = Array.from(
    { length: MAX_HTML5_MEDIA_ELEMENTS },
    () => ({
      tagName: 'VIDEO',
      currentSrc: '',
      src: '',
      querySelectorAll: () => [],
      duration: Number.NaN,
      videoWidth: 0,
      videoHeight: 0,
      getAttribute: () => null
    })
  )

  elements.push({
    tagName: 'VIDEO',
    currentSrc: 'https://media.example/late-video.mp4',
    src: 'https://media.example/late-video.mp4',
    querySelectorAll: () => [],
    duration: 60,
    videoWidth: 1920,
    videoHeight: 1080,
    getAttribute: () => null
  })

  const rawResult = runInNewContext(
    HTML5_MEDIA_INSPECTION_SCRIPT,
    {
      document: {
        title: 'Bounded scan fixture',
        querySelectorAll: () => elements
      }
    }
  )

  assert.deepEqual(
    JSON.parse(JSON.stringify(rawResult)),
    []
  )
})

test('inspection execution deduplicates sources and respects the element limit', () => {
  const elements = Array.from(
    { length: MAX_HTML5_MEDIA_ELEMENTS + 20 },
    (_, index) => ({
      tagName: 'VIDEO',
      currentSrc: `https://media.example/video-${index}.mp4`,
      src: `https://media.example/video-${index}.mp4`,
      querySelectorAll: () => [],
      duration: Number.NaN,
      videoWidth: 1280,
      videoHeight: 720,
      getAttribute: () => null
    })
  )

  elements.push({
    ...elements[0]
  })

  const fakeDocument = {
    title: 'Video collection',
    querySelectorAll: () => elements
  }

  const rawResult = runInNewContext(
    HTML5_MEDIA_INSPECTION_SCRIPT,
    { document: fakeDocument }
  )

  const result = JSON.parse(JSON.stringify(rawResult))

  assert.equal(result.length, MAX_HTML5_MEDIA_ELEMENTS)

  assert.equal(
    new Set(result.map((item: { url: string }) => item.url)).size,
    result.length
  )
})
test('inspection script uses the expected isolated world', () => {
  assert.equal(HTML5_MEDIA_ISOLATED_WORLD_ID, 100)
  assert.equal(MAX_HTML5_MEDIA_ELEMENTS, 100)

  assert.match(
    HTML5_MEDIA_INSPECTION_SCRIPT,
    /querySelectorAll\('video, audio'\)/
  )
})

test('inspection script reads media sources and basic metadata', () => {
  assert.match(HTML5_MEDIA_INSPECTION_SCRIPT, /currentSrc/)
  assert.match(HTML5_MEDIA_INSPECTION_SCRIPT, /videoWidth/)
  assert.match(HTML5_MEDIA_INSPECTION_SCRIPT, /videoHeight/)
  assert.match(HTML5_MEDIA_INSPECTION_SCRIPT, /duration/)
  assert.match(HTML5_MEDIA_INSPECTION_SCRIPT, /mimeType/)
})

test('inspection script does not access privileged APIs or make network requests', () => {
  assert.doesNotMatch(HTML5_MEDIA_INSPECTION_SCRIPT, /ipcRenderer/)
  assert.doesNotMatch(HTML5_MEDIA_INSPECTION_SCRIPT, /contextBridge/)
  assert.doesNotMatch(HTML5_MEDIA_INSPECTION_SCRIPT, /window\.velo/)
  assert.doesNotMatch(HTML5_MEDIA_INSPECTION_SCRIPT, /fetch\s*\(/)
  assert.doesNotMatch(HTML5_MEDIA_INSPECTION_SCRIPT, /XMLHttpRequest/)
  assert.doesNotMatch(HTML5_MEDIA_INSPECTION_SCRIPT, /document\.cookie/)
})

test('parses video metadata into a main-process candidate', () => {
  const result = parseHtml5MediaInspectionResult([
    {
      url: 'https://media.example/video.mp4?token=private',
      kind: 'video',
      title: 'Sample video',
      mimeType: 'video/mp4',
      width: 1920,
      height: 1080,
      durationSeconds: 125.5
    }
  ])

  assert.deepEqual(result, [
    {
      url: 'https://media.example/video.mp4?token=private',
      kind: 'video',
      source: 'html5',
      title: 'Sample video',
      mimeType: 'video/mp4',
      container: null,
      width: 1920,
      height: 1080,
      durationSeconds: 125.5,
      sizeBytes: null,
      protection: 'unknown'
    }
  ])
})

test('parses audio metadata without inventing video dimensions', () => {
  const result = parseHtml5MediaInspectionResult([
    {
      url: 'https://media.example/audio.mp3',
      kind: 'audio',
      title: 'Sample audio',
      mimeType: 'audio/mpeg',
      width: 1920,
      height: 1080,
      durationSeconds: 60
    }
  ])

  assert.equal(result.length, 1)
  assert.equal(result[0].kind, 'audio')
  assert.equal(result[0].width, null)
  assert.equal(result[0].height, null)
  assert.equal(result[0].durationSeconds, 60)
})

test('ignores malformed records and unsupported media kinds', () => {
  const result = parseHtml5MediaInspectionResult([
    null,
    undefined,
    'not a record',
    [],
    {},
    { url: '', kind: 'video' },
    { url: 'https://media.example/video.mp4', kind: 'iframe' },
    { url: ' https://media.example/video.mp4 ', kind: 'video' },
    { url: 'x'.repeat(17000), kind: 'video' }
  ])

  assert.deepEqual(result, [])
})

test('bounds metadata and rejects invalid dimensions and durations', () => {
  const result = parseHtml5MediaInspectionResult([
    {
      url: 'https://media.example/video.mp4',
      kind: 'video',
      title: 'T'.repeat(600),
      mimeType: 'm'.repeat(200),
      width: 100000,
      height: -1,
      durationSeconds: Number.POSITIVE_INFINITY
    }
  ])

  assert.equal(result.length, 1)
  assert.equal(result[0].title?.length, 512)
  assert.equal(result[0].mimeType?.length, 128)
  assert.equal(result[0].width, null)
  assert.equal(result[0].height, null)
  assert.equal(result[0].durationSeconds, null)
})

test('deduplicates identical media URLs within one inspection result', () => {
  const record = {
    url: 'https://media.example/video.mp4',
    kind: 'video'
  }

  const result = parseHtml5MediaInspectionResult([
    record,
    { ...record },
    {
      url: 'https://media.example/audio.mp3',
      kind: 'audio'
    }
  ])

  assert.equal(result.length, 2)
})

test('limits one inspection result to the maximum number of elements', () => {
  const records = Array.from(
    { length: MAX_HTML5_MEDIA_ELEMENTS + 20 },
    (_, index) => ({
      url: `https://media.example/video-${index}.mp4`,
      kind: 'video'
    })
  )

  const result = parseHtml5MediaInspectionResult(records)

  assert.equal(result.length, MAX_HTML5_MEDIA_ELEMENTS)
})

test('returns an empty result for non-array execution output', () => {
  assert.deepEqual(parseHtml5MediaInspectionResult(null), [])
  assert.deepEqual(parseHtml5MediaInspectionResult(undefined), [])
  assert.deepEqual(parseHtml5MediaInspectionResult({}), [])
  assert.deepEqual(parseHtml5MediaInspectionResult('invalid'), [])
})
