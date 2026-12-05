import { create } from 'zustand'

export type AppView = 'browser' | 'downloads' | 'settings' | 'about' | 'diagnostics'

interface Notice {
  id: number
  text: string
  createdAt: number
}

interface UiState {
  view: AppView
  detectionOpen: boolean
  notice: Notice | null
  addressFocusRequest: number
  setView: (view: AppView) => void
  requestAddressFocus: () => void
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
  addressFocusRequest: 0,
  setView: (view) => set({ view }),
  requestAddressFocus: () =>
    set((state) => ({ addressFocusRequest: state.addressFocusRequest + 1 })),
  toggleDetection: () => set((state) => ({ view: 'browser', detectionOpen: !state.detectionOpen })),
  openDetection: () => set({ view: 'browser', detectionOpen: true }),
  closeDetection: () => set({ detectionOpen: false }),
  showNotice: (text) => {
    noticeCounter += 1
    set({ notice: { id: noticeCounter, text, createdAt: Date.now() } })
  },
  clearNotice: (id) => set((state) => (state.notice?.id === id ? { notice: null } : state))
}))