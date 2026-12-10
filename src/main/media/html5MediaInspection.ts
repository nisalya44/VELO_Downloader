import type { MediaCandidateInput } from './MediaDetectionCoordinator'
import { AD_CONTEXT_SCRIPT } from '../detection/adDetection.ts'

export const HTML5_MEDIA_ISOLATED_WORLD_ID = 100

export const MAX_HTML5_MEDIA_ELEMENTS = 100
export const MAX_HTML5_MEDIA_URL_LENGTH = 16_384

/**
 * This script runs only in Electron's isolated JavaScript world.
 *
 * It reads the main document's native HTMLMediaElement collection.
 * Its result is untrusted input and must be validated in the main process.
 *
 * No IPC, preload API, network request, cookie access or page modification.
 */
export const HTML5_MEDIA_INSPECTION_SCRIPT = String.raw`
(() => {
  const MAX_ELEMENTS = 100
  const MAX_URL_LENGTH = 16384
  const elements = document.querySelectorAll('video, audio')
  const elementCount = Math.min(elements.length, MAX_ELEMENTS)
  const seen = new Set()
  const results = []
${AD_CONTEXT_SCRIPT}
  for (let index = 0; index < elementCount; index++) {
    const element = elements[index]

    const kind = element.tagName.toLowerCase() === 'video'
      ? 'video'
      : 'audio'

    const sourceElements = Array.from(element.querySelectorAll('source'))

    const currentUrl =
      typeof element.currentSrc === 'string' && element.currentSrc.length > 0
        ? element.currentSrc
        : typeof element.src === 'string'
          ? element.src
          : ''

    const url = currentUrl || sourceElements[0]?.src || ''

    if (
      typeof url !== 'string' ||
      url.length === 0 ||
      url.length > MAX_URL_LENGTH
    ) {
      continue
    }

    const key = kind + '\u0000' + url

    if (seen.has(key)) continue
    seen.add(key)

    const selectedSource =
      sourceElements.find((source) => source.src === url) ??
      sourceElements[0] ??
      null

    const rawDuration = element.duration

    const durationSeconds =
      Number.isFinite(rawDuration) && rawDuration >= 0
        ? rawDuration
        : null

    const isVideo = kind === 'video'

    const width =
      isVideo &&
      Number.isInteger(element.videoWidth) &&
      element.videoWidth > 0 &&
      element.videoWidth <= 32768
        ? element.videoWidth
        : null

    const height =
      isVideo &&
      Number.isInteger(element.videoHeight) &&
      element.videoHeight > 0 &&
      element.videoHeight <= 32768
        ? element.videoHeight
        : null

    // YouTube marks its player with these classes while an in-video ad is running.
    const adPlaying =
      typeof element.closest === 'function' &&
      element.closest('.ad-showing, .ad-interrupting') !== null

    const title = adPlaying ? 'Ad playing in this video' :
      element.getAttribute('title') ||
      element.getAttribute('aria-label') ||
      document.title ||
      null

    const mimeType = selectedSource?.getAttribute('type') || null

    results.push({
      url,
      kind,
      title,
      mimeType,
      width,
      height,
      durationSeconds,
      ...(inAdBox(element) ? { adContext: true } : {}),
      ...(adPlaying ? { adPlaying: true } : {})
    })
  }

  return results
})()
`

function boundedText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null

  const normalized = value.trim()

  if (normalized.length === 0) return null

  return normalized.slice(0, maxLength)
}

function validDimension(value: unknown): number | null {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 32768
  )
    ? value
    : null
}

function validDuration(value: unknown): number | null {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0
  )
    ? value
    : null
}

/**
 * Converts isolated-world execution output into main-process candidates.
 * URL protocol and credential validation remains authoritative in
 * MediaDetectionCoordinator.addCandidate().
 */
export function parseHtml5MediaInspectionResult(
  value: unknown
): MediaCandidateInput[] {
  if (!Array.isArray(value)) return []

  const candidates: MediaCandidateInput[] = []
  const seen = new Set<string>()

  for (const item of value.slice(0, MAX_HTML5_MEDIA_ELEMENTS)) {
    if (
      typeof item !== 'object' ||
      item === null ||
      Array.isArray(item)
    ) {
      continue
    }

    const record = item as Record<string, unknown>

    const kind = record.kind

    if (kind !== 'video' && kind !== 'audio') continue

    const url = record.url

    if (
      typeof url !== 'string' ||
      url.length === 0 ||
      url.length > MAX_HTML5_MEDIA_URL_LENGTH ||
      url !== url.trim()
    ) {
      continue
    }

    const key = kind + '\u0000' + url

    if (seen.has(key)) continue
    seen.add(key)

    candidates.push({
      url,
      kind,
      source: 'html5',
      title: boundedText(record.title, 512),
      mimeType: boundedText(record.mimeType, 128),
      container: null,
      width: kind === 'video' ? validDimension(record.width) : null,
      height: kind === 'video' ? validDimension(record.height) : null,
      durationSeconds: validDuration(record.durationSeconds),
      sizeBytes: null,
      protection: 'unknown',
      ...(record.adContext === true ? { adContext: true } : {}),
      ...(record.adPlaying === true ? { adPlaying: true } : {})
    })
  }

  return candidates
}