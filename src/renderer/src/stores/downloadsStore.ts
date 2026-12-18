import { create } from 'zustand'
import { THUMBNAIL_UNCHANGED, type DownloadFilter, type DownloadItemView } from '@shared/downloads'

interface DownloadsState {
  /** Populated by the main-process download engine in Phase 5. Nothing in the UI creates items. */
  items: DownloadItemView[]
  filter: DownloadFilter
  query: string
  setFilter: (filter: DownloadFilter) => void
  setQuery: (query: string) => void
  setItems: (items: DownloadItemView[]) => void
}

export const useDownloadsStore = create<DownloadsState>()((set, get) => ({
  items: [],
  filter: 'all',
  query: '',
  setFilter: (filter) => set({ filter }),
  setQuery: (query) => set({ query }),
  setItems: (items) => {
    const previous = new Map(get().items.map((item) => [item.id, item.thumbnailUrl]))
    set({
      items: items.map((item) =>
        item.thumbnailUrl === THUMBNAIL_UNCHANGED
          ? { ...item, thumbnailUrl: previous.get(item.id) ?? null }
          : { ...item }
      )
    })
  }
}))