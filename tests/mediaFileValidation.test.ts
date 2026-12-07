import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  getMediaFileSpecification,
  validateMediaContentType,
  validateMediaFilePrefix
} from '../src/main/downloads/MediaFileValidation.ts'

const id3Mp3Prefix = Buffer.from([
  0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0xff, 0xfb, 0x90, 0x64, 0x00, 0x00
])

test('recognizes supported media extensions and ignores unrelated extensions', () => {
  assert.equal(getMediaFileSpecification('song.MP3')?.extension, 'mp3')
  assert.equal(getMediaFileSpecification('movie.mp4')?.extension, 'mp4')
  assert.equal(getMediaFileSpecification('unrelated.bin'), null)
})

test('accepts audio MIME types that match an MP3 file', () => {
  assert.deepEqual(validateMediaContentType('song.mp3', 'audio/mpeg; charset=binary'), {
    valid: true,
    reason: null
  })
})

test('rejects HTML and JSON error pages even when the URL ends in .mp3', () => {
  for (const type of ['text/html', 'application/json', 'text/plain']) {
    assert.equal(validateMediaContentType('failure.mp3', type).valid, false)
  }
})

test('rejects a video MIME type for an MP3 destination', () => {
  assert.equal(validateMediaContentType('no_input.mp3', 'video/mp4').valid, false)
})

test('allows absent or generic binary MIME types but requires a signature check', () => {
  assert.equal(validateMediaContentType('song.mp3', null).valid, true)
  assert.equal(validateMediaContentType('song.mp3', 'application/octet-stream').valid, true)
  assert.equal(validateMediaFilePrefix('song.mp3', Buffer.alloc(16)).valid, false)
})

test('accepts a recognizable ID3 MP3 header', () => {
  assert.equal(validateMediaFilePrefix('song.mp3', id3Mp3Prefix).valid, true)
})

test('accepts a recognizable MPEG audio frame without an ID3 tag', () => {
  const frame = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
  assert.equal(validateMediaFilePrefix('song.mp3', frame).valid, true)
})

test('rejects a text response masquerading as MP3 bytes', () => {
  const html = Buffer.from('<html><body>not an mp3</body></html>')
  assert.equal(validateMediaFilePrefix('no_input.mp3', html.subarray(0, 16)).valid, false)
})

test('accepts MP4, WebM, Ogg, FLAC, WAV, AVI and AAC signatures', () => {
  assert.equal(validateMediaFilePrefix('movie.mp4', Buffer.from('0000ftypisom')) .valid, true)
  assert.equal(validateMediaFilePrefix('movie.webm', Buffer.from([0x1a, 0x45, 0xdf, 0xa3])).valid, true)
  assert.equal(validateMediaFilePrefix('sound.ogg', Buffer.from('OggS')).valid, true)
  assert.equal(validateMediaFilePrefix('sound.flac', Buffer.from('fLaC')).valid, true)
  assert.equal(validateMediaFilePrefix('sound.wav', Buffer.from('RIFF0000WAVE')).valid, true)
  assert.equal(validateMediaFilePrefix('movie.avi', Buffer.from('RIFF0000AVI ')).valid, true)
  assert.equal(validateMediaFilePrefix('sound.aac', Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x00, 0x00, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0])).valid, true)
})

test('does not impose a minimum media-file size rule', () => {
  // A short but structurally recognizable audio file must not be rejected by size alone.
  const shortMp3 = id3Mp3Prefix.subarray(0, 16)
  assert.equal(shortMp3.byteLength, 16)
  assert.equal(validateMediaFilePrefix('short.mp3', shortMp3).valid, true)
})
