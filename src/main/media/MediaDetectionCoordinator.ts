import { randomUUID } from 'node:crypto'
import type {
  EmbeddedStreamingActivitySummary,
  MediaCandidateSummary,
  MediaDetectionSnapshot,
  MediaDetectionSource,
  MediaKind,
  MediaProtection
} from '../../shared/media'
import { isAdUrl } from '../detection/adDetection.ts'

const MAX_SOURCE_URL_LENGTH = 16_384
const MAX_CAPTION_FILES_PER_TAB = 40
const DEFAULT_MAX_CANDIDATES_PER_TAB = 100

/** Query parameters that only select a chunk of the same file (Facebook, some CDNs). */
const RANGE_QUERY_PARAMS = ['bytestart', 'byteend', 'range', 'rn', 'rbuf']

/**
 * The same file is often requested many times with different byte ranges. Those requests are one
 * media file, so they are merged, and the stored address is the whole-file one (no range limits).
 */
export function normalizeMediaUrl(rawUrl: string): string {
  if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) return rawUrl
  try {
    const parsed = new URL(rawUrl)
    let changed = false
    for (const name of RANGE_QUERY_PARAMS) {
      if (parsed.searchParams.has(name)) {
        parsed.searchParams.delete(name)
        changed = true
      }
    }
    return changed ? parsed.href : rawUrl
  } catch {
    return rawUrl
  }
}
const MAX_DIMENSION = 32_768
// Only main-frame cross-document navigation invalidates candidates.
export function isNewMainFrameDocumentNavigation(details: {
  isMainFrame: boolean
  isSameDocument: boolean
}): boolean {
  return details.isMainFrame && !details.isSameDocument
}

const VALID_KINDS = new Set<MediaKind>(['video', 'audio', 'unknown'])
const VALID_SOURCES = new Set<MediaDetectionSource>([
  'html5',
  'network',
  'hls',
  'dash',
  'site-extractor'
])
const VALID_PROTECTION = new Set<MediaProtection>([
  'unknown',
  'drm-protected'
])

export interface MediaCandidateInput {
  /** Sensitive source URL: retained in the main process only. */
  url: string
  kind: MediaKind
  source: MediaDetectionSource
  title?: string | null
  mimeType?: string | null
  container?: string | null
  width?: number | null
  height?: number | null
  durationSeconds?: number | null
  sizeBytes?: number | null
  protection?: MediaProtection
  /** The page shows this inside a box it labels as ad space. */
  adContext?: boolean
  /** The player says an ad is running right now. */
  adPlaying?: boolean
  /** Internal Electron processId:routingId identity. */
  frameId?: string | null
}

interface StoredCandidate {
  summary: MediaCandidateSummary
  sourceUrl: string
  frameId: string | null
}

interface TabDetectionState {
  generation: number
  revision: number
  candidates: Map<string, StoredCandidate>
  /** Internal frame ID to provider mapping. Never exposed to the renderer. */
  streamingActivities: Map<string, EmbeddedStreamingActivitySummary['provider']>
  /** Caption file addresses the document requested. Never exposed to the renderer. */
  captionUrls: Set<string>
}

export interface MediaDetectionCoordinatorOptions {
  createId?: () => string
  now?: () => number
  maxCandidatesPerTab?: number
}

function boundedText(value: string | null | undefined, maxLength: number): string | null {
  if (typeof value !== 'string') return null

  const normalized = value.trim()
  return normalized === '' ? null : normalized.slice(0, maxLength)
}

function dimension(value: number | null | undefined): number | null {
  if (value == null) return null

  return Number.isInteger(value) && value >= 1 && value <= MAX_DIMENSION
    ? value
    : null
}

function size(value: number | null | undefined): number | null {
  if (value == null) return null

  return Number.isSafeInteger(value) && value >= 0 ? value : null
}

function duration(value: number | null | undefined): number | null {
  if (value == null) return null

  return Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * Media source policy:
 * - HTTP and HTTPS are permitted without embedded credentials.
 * - Blob URLs are retained only for HTML5 media inspection.
 * - File, data, javascript and other protocols are refused.
 */
function isAllowedSourceUrl(rawUrl: string, source: MediaDetectionSource): boolean {
  let parsed: URL

  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }

  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    return (
      parsed.hostname !== '' &&
      parsed.username === '' &&
      parsed.password === ''
    )
  }

  if (parsed.protocol !== 'blob:' || source !== 'html5' || parsed.origin === 'null') {
    return false
  }

  try {
    const origin = new URL(parsed.origin)

    return (
      (origin.protocol === 'http:' || origin.protocol === 'https:') &&
      origin.hostname !== '' &&
      origin.username === '' &&
      origin.password === ''
    )
  } catch {
    return false
  }
}

/**
 * Main-process owner of media detection state.
 *
 * Sensitive source URLs never appear in MediaDetectionSnapshot.
 * No Electron dependency: lifecycle rules remain independently testable.
 */
export class MediaDetectionCoordinator {
  private readonly tabs = new Map<string, TabDetectionState>()
  private readonly createId: () => string
  private readonly now: () => number
  private readonly maxCandidatesPerTab: number
  private disposed = false

  constructor(options: MediaDetectionCoordinatorOptions = {}) {
    this.createId = options.createId ?? randomUUID
    this.now = options.now ?? Date.now
    this.maxCandidatesPerTab =
      options.maxCandidatesPerTab ?? DEFAULT_MAX_CANDIDATES_PER_TAB

    if (
      !Number.isInteger(this.maxCandidatesPerTab) ||
      this.maxCandidatesPerTab < 1 ||
      this.maxCandidatesPerTab > 500
    ) {
      throw new RangeError('maxCandidatesPerTab must be between 1 and 500.')
    }
  }

  /** Registers a tab. Repeated registration does not reset existing state. */
  registerTab(tabId: string): MediaDetectionSnapshot | null {
    if (this.disposed || !/^[A-Za-z0-9-]{1,64}$/.test(tabId)) return null

    if (!this.tabs.has(tabId)) {
      this.tabs.set(tabId, {
        generation: 0,
        revision: 0,
        candidates: new Map(),
        streamingActivities: new Map(),
        captionUrls: new Set()
      })
    }

    return this.getSnapshot(tabId)
  }

  /** Starts a new document generation and removes previous-document candidates. */
  beginDocumentNavigation(tabId: string): MediaDetectionSnapshot | null {
    return this.resetDocument(tabId)
  }

  /** Invalidates candidates after a renderer crash or equivalent document loss. */
  invalidateDocument(tabId: string): MediaDetectionSnapshot | null {
    return this.resetDocument(tabId)
  }

  /** Adds a candidate only when its originating document generation is still current. */
  addCandidate(
    tabId: string,
    generation: number,
    input: MediaCandidateInput
  ): MediaDetectionSnapshot | null {
    const state = this.activeState(tabId)

    if (
      !state ||
      typeof input !== 'object' ||
      input === null ||
      !Number.isSafeInteger(generation) ||
      generation !== state.generation ||
      typeof input.url !== 'string' ||
      input.url.trim() === '' ||
      input.url !== input.url.trim() ||
      input.url.length > MAX_SOURCE_URL_LENGTH ||
      !VALID_KINDS.has(input.kind) ||
      !VALID_SOURCES.has(input.source) ||
      !isAllowedSourceUrl(input.url, input.source)
    ) {
      return null
    }

    const frameId = input.frameId ?? null

    if (
      frameId !== null &&
      (
        typeof frameId !== 'string' ||
        frameId.length > 64 ||
        !/^\d+:\d+$/.test(frameId)
      )
    ) {
      return null
    }

    const protection = input.protection ?? 'unknown'

    if (!VALID_PROTECTION.has(protection)) return null

    const details = {
      kind: input.kind,
      source: input.source,
      title: boundedText(input.title, 512),
      mimeType: boundedText(input.mimeType, 128),
      container: boundedText(input.container, 32),
      width: dimension(input.width),
      height: dimension(input.height),
      durationSeconds: duration(input.durationSeconds),
      sizeBytes: size(input.sizeBytes),
      protection
    }

    const mediaUrl = normalizeMediaUrl(input.url)

    // A player fed through a blob address can swap between ads and the real video, so a
    // label around it proves nothing. Only a file with its own address is marked by its box.
    const isBlob = mediaUrl.startsWith('blob:')
    const isAd = isAdUrl(mediaUrl) || input.adPlaying === true || (input.adContext === true && !isBlob)

    // If the ad was seen a moment before the player announced it, drop that unmarked entry.
    if (input.adPlaying === true) {
      for (const [id, { summary, sourceUrl }] of state.candidates) {
        if (sourceUrl === mediaUrl && !summary.isAd && summary.durationSeconds === details.durationSeconds) {
          state.candidates.delete(id)
          state.revision += 1
        }
      }
    }

    // One player can stream an ad and then the real video through the same blob address,
    // so those stay two separate entries.
    const existing = [...state.candidates.values()].find(
      ({ summary, sourceUrl, frameId: existingFrameId }) =>
        sourceUrl === mediaUrl &&
        existingFrameId === frameId &&
        (!isBlob || (summary.isAd === true) === isAd)
    )

    if (existing) {
      const previous = existing.summary

      const merged: MediaCandidateSummary = {
        ...previous,
        ...details,
        kind: details.kind === 'unknown' ? previous.kind : details.kind,
        source:
          previous.source === 'html5' || details.source === 'html5'
            ? 'html5'
            : details.source,
        title: details.title ?? previous.title,
        mimeType: details.mimeType ?? previous.mimeType,
        container: details.container ?? previous.container,
        width: details.width ?? previous.width,
        height: details.height ?? previous.height,
        durationSeconds: details.durationSeconds ?? previous.durationSeconds,
        sizeBytes: details.sizeBytes ?? previous.sizeBytes,
        protection:
          previous.protection === 'drm-protected'
            ? previous.protection
            : details.protection,
        ...(isAd ? { isAd: true } : {})
      }

      const changed =
        previous.isAd !== merged.isAd ||
        previous.kind !== merged.kind ||
        previous.source !== merged.source ||
        previous.title !== merged.title ||
        previous.mimeType !== merged.mimeType ||
        previous.container !== merged.container ||
        previous.width !== merged.width ||
        previous.height !== merged.height ||
        previous.durationSeconds !== merged.durationSeconds ||
        previous.sizeBytes !== merged.sizeBytes ||
        previous.protection !== merged.protection

      if (!changed) return this.getSnapshot(tabId)

      existing.summary = merged
      state.revision += 1

      return this.getSnapshot(tabId)
    }
    if (state.candidates.size >= this.maxCandidatesPerTab) return null

    const id = this.createId()
    const detectedAt = this.now()

    if (
      typeof id !== 'string' ||
      id.length === 0 ||
      id.length > 64 ||
      state.candidates.has(id) ||
      !Number.isFinite(detectedAt) ||
      detectedAt < 0
    ) {
      return null
    }

    const summary: MediaCandidateSummary = {
      id,
      tabId,
      ...details,
      ...(isAd ? { isAd: true } : {}),
      detectedAt
    }

    state.candidates.set(id, {
      summary,
      sourceUrl: mediaUrl,
      frameId
    })

    state.revision += 1

    return this.getSnapshot(tabId)
  }

  /**
   * Removes candidates from a navigating iframe without clearing
   * candidates belonging to the main document or other frames.
   */
  /**
   * Records embedded YouTube playback activity.
   *
   * Only the provider and internal frame identity are retained.
   * Repeated requests do not create repeated UI events or candidates.
   */
  recordEmbeddedStreamingActivity(
    tabId: string,
    generation: number,
    frameId: string,
    provider: EmbeddedStreamingActivitySummary['provider']
  ): MediaDetectionSnapshot | null {
    const state = this.activeState(tabId)

    if (
      !state ||
      generation !== state.generation ||
      provider !== 'youtube' ||
      typeof frameId !== 'string' ||
      frameId.length > 64 ||
      !/^\d+:\d+$/.test(frameId)
    ) {
      return null
    }

    if (state.streamingActivities.has(frameId)) {
      return this.getSnapshot(tabId)
    }

    const providerAlreadyVisible = [
      ...state.streamingActivities.values()
    ].includes(provider)

    state.streamingActivities.set(frameId, provider)

    // Emit a new revision only when the visible provider summary changes.
    if (!providerAlreadyVisible) {
      state.revision += 1
    }

    return this.getSnapshot(tabId)
  }
  clearFrameCandidates(
    tabId: string,
    generation: number,
    frameId: string
  ): MediaDetectionSnapshot | null {
    const state = this.activeState(tabId)

    if (
      !state ||
      generation !== state.generation ||
      typeof frameId !== 'string' ||
      frameId.length > 64 ||
      !/^\d+:\d+$/.test(frameId)
    ) {
      return null
    }

    let changed = false

    for (const [candidateId, candidate] of state.candidates) {
      if (candidate.frameId === frameId) {
        state.candidates.delete(candidateId)
        changed = true
      }
    }

    const removedActivity = state.streamingActivities.delete(frameId)

    if (
      removedActivity &&
      ![...state.streamingActivities.values()].includes('youtube')
    ) {
      changed = true
    }

    if (changed) {
      state.revision += 1
    }

    return this.getSnapshot(tabId)
  }
  /** Removes a candidate only for the current generation of its owning tab. */
  removeCandidate(
    tabId: string,
    generation: number,
    candidateId: string
  ): MediaDetectionSnapshot | null {
    const state = this.activeState(tabId)

    if (!state || generation !== state.generation) return null
    if (!state.candidates.delete(candidateId)) return null

    state.revision += 1
    return this.getSnapshot(tabId)
  }

  getSnapshot(tabId: string): MediaDetectionSnapshot | null {
    const state = this.activeState(tabId)
    if (!state) return null

    const visibleProviders = new Set(state.streamingActivities.values())

    return {
      tabId,
      generation: state.generation,
      revision: state.revision,
      candidates: [...state.candidates.values()].map(({ summary }) => ({
        ...summary
      })),
      streamingActivities: [...visibleProviders].map((provider) => ({
        provider,
        kind: 'embedded-streaming' as const
      }))
    }
  }

/**
   * Internal main-process-only lookup for future manifest analysis.
   *
   * Never expose this method through IPC, preload or renderer contracts.
   * A source URL is returned only for the exact current tab generation.
   */
  getSourceUrlForMainProcess(
    tabId: string,
    generation: number,
    candidateId: string
  ): string | null {
    const state = this.activeState(tabId)

    if (!state || generation !== state.generation) return null

    return state.candidates.get(candidateId)?.sourceUrl ?? null
  }

  /**
   * Main-process-only list of the http(s) media addresses seen in a tab's current document.
   * Used by the extraction engine to find the page's own video. Blob URLs and DRM-marked
   * candidates are left out. Never expose through IPC.
   */
  listHttpSourcesForMainProcess(tabId: string): Array<{
    url: string
    source: MediaDetectionSource
    container: string | null
    durationSeconds: number | null
    kind: MediaKind
    isAd?: boolean
  }> {
    const state = this.activeState(tabId)
    if (!state) return []

    const found: ReturnType<MediaDetectionCoordinator['listHttpSourcesForMainProcess']> = []
    for (const { summary, sourceUrl } of state.candidates.values()) {
      if (summary.protection === 'drm-protected') continue
      if (!sourceUrl.startsWith('http://') && !sourceUrl.startsWith('https://')) continue
      found.push({
        url: sourceUrl,
        source: summary.source,
        container: summary.container,
        durationSeconds: summary.durationSeconds,
        kind: summary.kind,
        ...(summary.isAd ? { isAd: true } : {})
      })
    }
    return found
  }

  /** One safe line per detected candidate (no query strings) for troubleshooting. Main process only. */
  debugSummaryForMainProcess(tabId: string): string[] {
    const state = this.activeState(tabId)
    if (!state) return []
    return [...state.candidates.values()].map(({ summary, sourceUrl }) => {
      let where = sourceUrl.slice(0, 20)
      try {
        const parsed = new URL(sourceUrl)
        where = `${parsed.protocol}//${parsed.host}${parsed.pathname}`.slice(0, 140)
      } catch {
        // keep the short prefix
      }
      return `${summary.source} ${where} duration=${summary.durationSeconds ?? '?'}`
    })
  }

  /** The longest media length the page's players reported, blob or not. Main process only. */
  longestDurationForMainProcess(tabId: string): number | null {
    const state = this.activeState(tabId)
    if (!state) return null
    let longest: number | null = null
    for (const { summary } of state.candidates.values()) {
      if (summary.isAd) continue
      const seconds = summary.durationSeconds
      if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 && (longest === null || seconds > longest)) {
        longest = seconds
      }
    }
    return longest
  }

  /** Remembers a caption file the current document requested. */
  addCaptionUrlForMainProcess(tabId: string, url: string): void {
    const state = this.activeState(tabId)
    if (state && state.captionUrls.size < MAX_CAPTION_FILES_PER_TAB) state.captionUrls.add(url)
  }

  listCaptionUrlsForMainProcess(tabId: string): string[] {
    return [...(this.activeState(tabId)?.captionUrls ?? [])]
  }

  /** Removes all state belonging to a closed tab. Safe to repeat. */
  closeTab(tabId: string): void {
    if (this.disposed) return
    this.tabs.delete(tabId)
  }

  /** Clears every tab and permanently closes the coordinator. */
  dispose(): void {
    if (this.disposed) return

    this.disposed = true
    this.tabs.clear()
  }

  private activeState(tabId: string): TabDetectionState | null {
    if (this.disposed) return null
    return this.tabs.get(tabId) ?? null
  }

  private resetDocument(tabId: string): MediaDetectionSnapshot | null {
    const state = this.activeState(tabId)
    if (!state) return null

    state.generation += 1
    state.revision += 1
    state.candidates.clear()
    state.streamingActivities.clear()
    state.captionUrls.clear()

    return this.getSnapshot(tabId)
  }
}