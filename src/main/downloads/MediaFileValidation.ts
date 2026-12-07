export interface MediaFileSpecification {
  extension: string
  probeBytes: number
}

export interface MediaValidationResult {
  valid: boolean
  reason: string | null
}

const SPECIFICATIONS: Record<string, MediaFileSpecification> = {
  mp3: { extension: 'mp3', probeBytes: 16 },
  mp4: { extension: 'mp4', probeBytes: 12 },
  m4v: { extension: 'm4v', probeBytes: 12 },
  m4a: { extension: 'm4a', probeBytes: 12 },
  mov: { extension: 'mov', probeBytes: 12 },
  webm: { extension: 'webm', probeBytes: 4 },
  ogv: { extension: 'ogv', probeBytes: 4 },
  oga: { extension: 'oga', probeBytes: 4 },
  ogg: { extension: 'ogg', probeBytes: 4 },
  opus: { extension: 'opus', probeBytes: 4 },
  flac: { extension: 'flac', probeBytes: 4 },
  wav: { extension: 'wav', probeBytes: 12 },
  avi: { extension: 'avi', probeBytes: 12 },
  aac: { extension: 'aac', probeBytes: 16 }
}

const MIME_TYPES: Record<string, ReadonlySet<string>> = {
  mp3: new Set(['audio/mpeg', 'audio/mp3', 'audio/x-mp3', 'audio/x-mpeg', 'audio/mpeg3', 'audio/x-mpeg-3']),
  mp4: new Set(['video/mp4', 'application/mp4']),
  m4v: new Set(['video/mp4', 'video/x-m4v', 'application/mp4']),
  m4a: new Set(['audio/mp4', 'audio/x-m4a', 'audio/aac', 'video/mp4', 'application/mp4']),
  mov: new Set(['video/quicktime', 'video/mp4']),
  webm: new Set(['video/webm', 'audio/webm']),
  ogv: new Set(['video/ogg', 'application/ogg']),
  oga: new Set(['audio/ogg', 'application/ogg', 'audio/vorbis', 'audio/opus']),
  ogg: new Set(['audio/ogg', 'application/ogg', 'video/ogg', 'audio/vorbis', 'audio/opus']),
  opus: new Set(['audio/opus', 'audio/ogg', 'audio/webm']),
  flac: new Set(['audio/flac', 'audio/x-flac']),
  wav: new Set(['audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave']),
  avi: new Set(['video/x-msvideo', 'video/avi']),
  aac: new Set(['audio/aac', 'audio/aacp', 'audio/x-aac', 'audio/mp4'])
}

const GENERIC_BINARY_TYPES = new Set([
  'application/octet-stream',
  'binary/octet-stream',
  'application/binary'
])

/** Returns a known file-signature specification, or null for unrelated extensions. */
export function getMediaFileSpecification(fileName: string): MediaFileSpecification | null {
  if (typeof fileName !== 'string') return null
  const dot = fileName.lastIndexOf('.')
  if (dot < 0) return null
  const extension = fileName.slice(dot + 1).toLowerCase()
  return SPECIFICATIONS[extension] ?? null
}

/**
 * Rejects obvious non-media/error responses and MIME mismatches before writing
 * bytes. Missing Content-Type and generic binary MIME types are allowed, but
 * the response must still pass the file-signature check.
 */
export function validateMediaContentType(
  fileName: string,
  rawContentType: string | null
): MediaValidationResult {
  const specification = getMediaFileSpecification(fileName)
  if (!specification || rawContentType === null || rawContentType.trim() === '') {
    return { valid: true, reason: null }
  }

  const contentType = rawContentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (GENERIC_BINARY_TYPES.has(contentType)) return { valid: true, reason: null }

  const accepted = MIME_TYPES[specification.extension]
  if (accepted?.has(contentType)) return { valid: true, reason: null }

  if (
    contentType === 'text/html' ||
    contentType === 'application/json' ||
    contentType === 'text/json' ||
    contentType === 'application/xml' ||
    contentType === 'text/xml' ||
    contentType.startsWith('text/')
  ) {
    return {
      valid: false,
      reason: `The server returned ${contentType} instead of a ${specification.extension.toUpperCase()} media file.`
    }
  }

  return {
    valid: false,
    reason: `The server Content-Type ${contentType || '(empty)'} does not match the .${specification.extension} file extension.`
  }
}

/** Checks the format signature before a new partial file is accepted or resumed. */
export function validateMediaFilePrefix(
  fileName: string,
  prefix: Uint8Array
): MediaValidationResult {
  const specification = getMediaFileSpecification(fileName)
  if (!specification) return { valid: true, reason: null }
  if (prefix.byteLength < specification.probeBytes) {
    return {
      valid: false,
      reason: `The response ended before a valid ${specification.extension.toUpperCase()} file signature could be verified.`
    }
  }

  const bytes = Buffer.from(prefix)
  let valid = false

  switch (specification.extension) {
    case 'mp3':
      valid = hasId3Header(bytes) || hasMpegAudioFrame(bytes)
      break
    case 'mp4':
    case 'm4v':
    case 'm4a':
    case 'mov':
      valid = bytes.toString('ascii', 4, 8) === 'ftyp'
      break
    case 'webm':
      valid = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
      break
    case 'ogv':
    case 'oga':
    case 'ogg':
    case 'opus':
      valid = bytes.toString('ascii', 0, 4) === 'OggS'
      break
    case 'flac':
      valid = bytes.toString('ascii', 0, 4) === 'fLaC'
      break
    case 'wav':
      valid = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE'
      break
    case 'avi':
      valid = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'AVI '
      break
    case 'aac':
      valid = hasAdtsFrame(bytes)
      break
  }

  return valid
    ? { valid: true, reason: null }
    : {
        valid: false,
        reason: `The downloaded response does not contain a recognizable ${specification.extension.toUpperCase()} file signature.`
      }
}

function hasId3Header(bytes: Buffer): boolean {
  return bytes.length >= 10 &&
    bytes.toString('ascii', 0, 3) === 'ID3' &&
    bytes[3]! >= 2 && bytes[3]! <= 4 &&
    (bytes[6]! & 0x80) === 0 &&
    (bytes[7]! & 0x80) === 0 &&
    (bytes[8]! & 0x80) === 0 &&
    (bytes[9]! & 0x80) === 0
}

function hasMpegAudioFrame(bytes: Buffer): boolean {
  for (let index = 0; index <= bytes.length - 2; index += 1) {
    const first = bytes[index]!
    const second = bytes[index + 1]!
    const sync = first === 0xff && (second & 0xe0) === 0xe0
    const version = (second >> 3) & 0x03
    const layer = (second >> 1) & 0x03
    if (sync && version !== 0x01 && layer !== 0x00) return true
  }
  return false
}

function hasAdtsFrame(bytes: Buffer): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0
}
