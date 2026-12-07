import { create } from 'zustand'
import type { MediaDetectionSnapshot } from '@shared/media'

interface MediaStoreState {
  /** Latest sanitized media snapshot, indexed by main-process tab id. */
  snapshotsByTabId: Record<string, MediaDetectionSnapshot>

  /** Apply a snapshot only when its document generation/revision is newer. */
  applySnapshot: (snapshot: MediaDetectionSnapshot) => void

  /** Remove snapshots for tabs that are no longer present in browser state. */
  retainTabs: (tabIds: readonly string[]) => void
}

/**
 * Renderer-side mirror only.
 *
 * The main process remains the source of truth. A newer document generation
 * always wins, and within one generation a higher revision always wins.
 */
export const useMediaStore = create<MediaStoreState>()((set) => ({
  snapshotsByTabId: {},

  applySnapshot: (snapshot) =>
    set((state) => {
      const current = state.snapshotsByTabId[snapshot.tabId]

      if (current) {
        if (snapshot.generation < current.generation) return state

        if (
          snapshot.generation === current.generation &&
          snapshot.revision <= current.revision
        ) {
          return state
        }
      }

      return {
        snapshotsByTabId: {
          ...state.snapshotsByTabId,
          [snapshot.tabId]: snapshot
        }
      }
    }),

  retainTabs: (tabIds) =>
    set((state) => {
      const retained = new Set(tabIds)
      const currentIds = Object.keys(state.snapshotsByTabId)

      const kept = currentIds.filter((tabId) => retained.has(tabId))

      if (kept.length === currentIds.length) return state

      const snapshotsByTabId: Record<string, MediaDetectionSnapshot> = {}

      for (const tabId of kept) {
        snapshotsByTabId[tabId] = state.snapshotsByTabId[tabId]
      }

      return { snapshotsByTabId }
    })
}))