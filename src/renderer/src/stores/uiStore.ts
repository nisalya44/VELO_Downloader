import { create } from 'zustand'

export type AppView = 'browser' | 'downloads' | 'history' | 'settings' | 'about' | 'diagnostics'

interface Notice {
  id: number
  text: string
  createdAt: number
}

interface UiState {
  view: AppView
  detectionOpen: boolean
  /** Which list the detection drawer shows. */
  detectionMode: 'video' | 'audio' | 'image'
  notice: Notice | null
  addressFocusRequest: number
  setView: (view: AppView) => void
  requestAddressFocus: () => void
  toggleDetection: () => void
  toggleAudioDetection: () => void
  toggleImageDetection: () => void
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
  detectionMode: 'video',
  notice: null,
  // Starts at 1 so the Toolbar treats opening VELO as a request to focus the address bar.
  addressFocusRequest: 1,
  setView: (view) => set({ view }),
  requestAddressFocus: () =>
    set((state) => ({ addressFocusRequest: state.addressFocusRequest + 1 })),
  // Each button closes the drawer only when its own list is showing; otherwise it switches to it.
  toggleDetection: () =>
    set((state) => ({
      view: 'browser',
      detectionOpen: !(state.detectionOpen && state.detectionMode === 'video'),
      detectionMode: 'video'
    })),
  toggleAudioDetection: () =>
    set((state) => ({
      view: 'browser',
      detectionOpen: !(state.detectionOpen && state.detectionMode === 'audio'),
      detectionMode: 'audio'
    })),
  toggleImageDetection: () =>
    set((state) => ({
      view: 'browser',
      detectionOpen: !(state.detectionOpen && state.detectionMode === 'image'),
      detectionMode: 'image'
    })),
  openDetection: () => set({ view: 'browser', detectionOpen: true, detectionMode: 'video' }),
  closeDetection: () => set({ detectionOpen: false }),
  showNotice: (text) => {
    noticeCounter += 1
    set({ notice: { id: noticeCounter, text, createdAt: Date.now() } })
  },
  clearNotice: (id) => set((state) => (state.notice?.id === id ? { notice: null } : state))
}))