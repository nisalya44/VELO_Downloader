import { create } from 'zustand'

/**
 * IN-MEMORY ONLY until Phase 6: values reset when VELO restarts.
 * Phase 6 loads and saves them through the main process.
 */
export type DefaultQuality = 'best' | '2160p' | '1440p' | '1080p' | '720p' | '480p' | '360p'
export type DefaultFormat = 'mp4' | 'webm' | 'mkv'

export interface SettingsValues {
  homePage: string
  defaultQuality: DefaultQuality
  defaultFormat: DefaultFormat
  maxConcurrentDownloads: number
  createSubfolders: boolean
  clipboardDetection: boolean
  notifications: boolean
}

export const DEFAULT_SETTINGS: SettingsValues = {
  homePage: 'https://duckduckgo.com/',
  defaultQuality: 'best',
  defaultFormat: 'mp4',
  maxConcurrentDownloads: 3,
  createSubfolders: false,
  clipboardDetection: false,
  notifications: true
}

interface SettingsState extends SettingsValues {
  update: <K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) => void
  reset: () => void
}

export const useSettingsStore = create<SettingsState>()((set) => ({
  ...DEFAULT_SETTINGS,
  update: (key, value) => set((state) => ({ ...state, [key]: value })),
  reset: () => set({ ...DEFAULT_SETTINGS })
}))