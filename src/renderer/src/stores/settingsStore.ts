import { create } from 'zustand'

/**
 * Saved in local storage so choices survive restarts. Phase 6 may move them to the main process.
 */
export type DefaultQuality = 'best' | '2160p' | '1440p' | '1080p' | '720p' | '480p' | '360p'
export type DefaultFormat = 'mp4' | 'webm' | 'mkv'

export type HomeButtonTarget = 'start-page' | 'custom'

export interface SettingsValues {
  /** What the toolbar's Home button opens. */
  homeButton: HomeButtonTarget
  homePage: string
  defaultQuality: DefaultQuality
  defaultFormat: DefaultFormat
  maxConcurrentDownloads: number
  createSubfolders: boolean
  clipboardDetection: boolean
  notifications: boolean
}

export const DEFAULT_SETTINGS: SettingsValues = {
  homeButton: 'start-page',
  homePage: 'https://www.google.com/',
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

const STORAGE_KEY = 'velo.settings.v1'

/** Keeps only saved values whose type matches the default, so a damaged file cannot break VELO. */
function load(): SettingsValues {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const result: Record<string, unknown> = { ...DEFAULT_SETTINGS }
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof SettingsValues)[]) {
      if (typeof parsed[key] === typeof DEFAULT_SETTINGS[key]) result[key] = parsed[key]
    }
    if (result.homeButton !== 'start-page' && result.homeButton !== 'custom') result.homeButton = 'start-page'
    return result as unknown as SettingsValues
  } catch {
    return DEFAULT_SETTINGS
  }
}

function save(state: SettingsValues): void {
  const values: Record<string, unknown> = {}
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof SettingsValues)[]) values[key] = state[key]
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(values))
  } catch {
    // Not fatal: the change still applies until VELO restarts.
  }
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  ...load(),
  update: (key, value) => {
    set((state) => ({ ...state, [key]: value }))
    save(get())
  },
  reset: () => {
    set({ ...DEFAULT_SETTINGS })
    save(get())
  }
}))

window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY) useSettingsStore.setState(load())
})