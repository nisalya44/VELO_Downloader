import { create } from 'zustand'

export type AppView = 'browser' | 'downloads' | 'settings' | 'about' | 'diagnostics'

interface Notice {
  id: number
  text: string
}

interface UiState {
  view: AppView
  detectionOpen: boolean
  notice: Notice | null
  setView: (view: AppView) => void
  toggleDetection: () => void
  openDetection: () => void
  closeDetection: () => void
  showNotice: (text: string) => void
  clearNotice: (id: number) => void
}

let noticeCounter = 0

/** Application-level UI state: which page is shown, drawer visibility, transient notices. */
export const useUiStore = create<UiState>()((set) => ({
  view: 'browser',
  detectionOpen: false,
  notice: null,
  setView: (view) => set({ view }),
  toggleDetection: () => set((state) => ({ view: 'browser', detectionOpen: !state.detectionOpen })),
  openDetection: () => set({ view: 'browser', detectionOpen: true }),
  closeDetection: () => set({ detectionOpen: false }),
  showNotice: (text) => {
    noticeCounter += 1
    set({ notice: { id: noticeCounter, text } })
  },
  clearNotice: (id) => set((state) => (state.notice?.id === id ? { notice: null } : state))
}))