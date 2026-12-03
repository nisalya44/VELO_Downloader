import { create } from 'zustand'

/**
 * UI-STATE ONLY until Phase 3. These tabs have no website views behind them.
 * In Phase 3 this store is driven by TabManager events from the main process.
 */
export const MAX_TABS = 30

export interface TabView {
  id: string
  title: string
  url: string
}

interface TabsState {
  tabs: TabView[]
  activeTabId: string
  addTab: () => boolean
  closeTab: (id: string) => void
  activateTab: (id: string) => void
}

let tabCounter = 1

function makeTab(): TabView {
  const id = `tab-${tabCounter}`
  tabCounter += 1
  return { id, title: 'New Tab', url: '' }
}

const initialTab = makeTab()

export const useTabsStore = create<TabsState>()((set, get) => ({
  tabs: [initialTab],
  activeTabId: initialTab.id,

  addTab: () => {
    if (get().tabs.length >= MAX_TABS) return false
    const tab = makeTab()
    set((state) => ({ tabs: [...state.tabs, tab], activeTabId: tab.id }))
    return true
  },

  closeTab: (id) =>
    set((state) => {
      const index = state.tabs.findIndex((tab) => tab.id === id)
      if (index === -1) return state
      const remaining = state.tabs.filter((tab) => tab.id !== id)
      if (remaining.length === 0) {
        const fresh = makeTab()
        return { tabs: [fresh], activeTabId: fresh.id }
      }
      if (state.activeTabId !== id) return { tabs: remaining }
      const next = remaining[Math.min(index, remaining.length - 1)]
      return { tabs: remaining, activeTabId: next.id }
    }),

  activateTab: (id) => set((state) => (state.tabs.some((tab) => tab.id === id) ? { activeTabId: id } : state))
}))