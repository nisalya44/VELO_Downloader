import type { MediaDetectionSnapshot } from '../../shared/media'
import type { MediaDetectionCoordinator } from './MediaDetectionCoordinator'
import {
  HTML5_MEDIA_INSPECTION_SCRIPT,
  HTML5_MEDIA_ISOLATED_WORLD_ID,
  parseHtml5MediaInspectionResult
} from './html5MediaInspection.ts'

const DEFAULT_DEBOUNCE_MS = 200
const MAX_DEBOUNCE_MS = 5_000

export interface Html5MediaInspectionContents {
  isDestroyed(): boolean
  readonly mainFrame?: {
    readonly processId: number
    readonly routingId: number
  }

  executeJavaScriptInIsolatedWorld(
    worldId: number,
    scripts: Array<{ code: string }>
  ): Promise<unknown>
}

export interface Html5MediaDetectorOptions {
  debounceMs?: number
  onSnapshot?: (snapshot: MediaDetectionSnapshot) => void
  onError?: (tabId: string, error: unknown) => void
}

interface InspectionState {
  readonly contents: Html5MediaInspectionContents
  readonly generation: number
  timer: ReturnType<typeof setTimeout> | null
  inFlight: boolean
  rerunRequested: boolean
}

/**
 * Coordinates bounded HTML5 media inspections for individual browser tabs.
 *
 * Security properties:
 * - Executes only a fixed script in an isolated JavaScript world.
 * - Never exposes raw media URLs through its snapshot callback.
 * - Treats execution output as untrusted data.
 * - Discards results belonging to stale documents.
 * - Does not overlap inspections for the same tab.
 */
export class Html5MediaDetector {
  private readonly coordinator: MediaDetectionCoordinator
  private readonly states = new Map<string, InspectionState>()
  private readonly debounceMs: number
  private readonly onSnapshot?: (snapshot: MediaDetectionSnapshot) => void
  private readonly onError?: (tabId: string, error: unknown) => void
  private disposed = false

  constructor(
    coordinator: MediaDetectionCoordinator,
    options: Html5MediaDetectorOptions = {}
  ) {
    this.coordinator = coordinator
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
    this.onSnapshot = options.onSnapshot
    this.onError = options.onError

    if (
      !Number.isInteger(this.debounceMs) ||
      this.debounceMs < 0 ||
      this.debounceMs > MAX_DEBOUNCE_MS
    ) {
      throw new RangeError(
        `debounceMs must be between 0 and ${MAX_DEBOUNCE_MS}.`
      )
    }
  }

  /**
   * Schedules an inspection for the current document.
   * Repeated events reset the debounce timer.
   */
  scheduleInspection(
    tabId: string,
    contents: Html5MediaInspectionContents
  ): void {
    if (this.disposed || contents.isDestroyed()) return

    const snapshot = this.coordinator.getSnapshot(tabId)
    if (!snapshot) return

    let state = this.states.get(tabId)

    if (
      state &&
      (
        state.contents !== contents ||
        state.generation !== snapshot.generation
      )
    ) {
      this.cancelState(state)
      this.states.delete(tabId)
      state = undefined
    }

    if (!state) {
      state = {
        contents,
        generation: snapshot.generation,
        timer: null,
        inFlight: false,
        rerunRequested: false
      }

      this.states.set(tabId, state)
    }

    if (state.timer !== null) {
      clearTimeout(state.timer)
    }

    const currentState = state

    state.timer = setTimeout(() => {
      currentState.timer = null
      void this.inspect(tabId, currentState)
    }, this.debounceMs)
  }

  /** Cancels pending work and invalidates the tab's inspection state. */
  invalidateTab(tabId: string): void {
    const state = this.states.get(tabId)
    if (!state) return

    this.cancelState(state)
    this.states.delete(tabId)
  }

  /** Removes all inspection state associated with a closed tab. */
  closeTab(tabId: string): void {
    this.invalidateTab(tabId)
  }

  /** Cancels every pending inspection and permanently disposes the detector. */
  dispose(): void {
    if (this.disposed) return

    this.disposed = true

    for (const state of this.states.values()) {
      this.cancelState(state)
    }

    this.states.clear()
  }

  private async inspect(
    tabId: string,
    state: InspectionState
  ): Promise<void> {
    if (!this.isCurrent(tabId, state)) return

    if (state.inFlight) {
      state.rerunRequested = true
      return
    }

    state.inFlight = true

    try {
      const result =
        await state.contents.executeJavaScriptInIsolatedWorld(
          HTML5_MEDIA_ISOLATED_WORLD_ID,
          [{ code: HTML5_MEDIA_INSPECTION_SCRIPT }]
        )

      // Navigation, closure or a renderer crash may have happened
      // while isolated-world JavaScript was executing.
      if (!this.isCurrent(tabId, state)) return

      const frame = state.contents.mainFrame

      const frameId =
        frame &&
        Number.isSafeInteger(frame.processId) &&
        Number.isSafeInteger(frame.routingId)
          ? `${frame.processId}:${frame.routingId}`
          : null

      const candidates = parseHtml5MediaInspectionResult(result).map(
        (candidate) => ({ ...candidate, frameId })
      )

      let latest = this.coordinator.getSnapshot(tabId)
      let changed = false

      for (const candidate of candidates) {
        const previousRevision = latest?.revision

        const next = this.coordinator.addCandidate(
          tabId,
          state.generation,
          candidate
        )

        if (!next) continue

        latest = next

        if (next.revision !== previousRevision) {
          changed = true
        }
      }

      if (changed && latest && this.isCurrent(tabId, state)) {
        this.onSnapshot?.(latest)
      }
    } catch (error) {
      if (this.isCurrent(tabId, state)) {
        try {
          this.onError?.(tabId, error)
        } catch {
          // An error observer must not break detector lifecycle handling.
        }
      }
    } finally {
      state.inFlight = false

      const rerun = state.rerunRequested
      state.rerunRequested = false

      if (rerun && this.isCurrent(tabId, state)) {
        this.scheduleInspection(tabId, state.contents)
      }
    }
  }

  private isCurrent(
    tabId: string,
    state: InspectionState
  ): boolean {
    if (this.disposed || this.states.get(tabId) !== state) {
      return false
    }

    if (state.contents.isDestroyed()) return false

    const snapshot = this.coordinator.getSnapshot(tabId)

    return (
      snapshot !== null &&
      snapshot.generation === state.generation
    )
  }

  private cancelState(state: InspectionState): void {
    if (state.timer !== null) {
      clearTimeout(state.timer)
      state.timer = null
    }

    state.rerunRequested = false
  }
}