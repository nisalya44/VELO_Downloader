import { create } from 'zustand'
import type { ThemeChoice } from '@shared/settings'

/**
 * Start page background. Saved in this window's local storage so it survives restarts
 * and is shared by every VELO window (they load the same UI origin).
 */
export type WallpaperPreset = 'flow' | 'aurora' | 'sunset' | 'midnight'

export interface AppearanceValues {
  theme: ThemeChoice
  wallpaper: WallpaperPreset | 'custom'
  /** A downscaled JPEG data URL the user picked, or null. */
  customImage: string | null
  /** 0–80: how much the custom image is darkened behind the controls. */
  dim: number
  /** 0–20 px of blur on the custom image. */
  blur: number
}

export const DEFAULT_APPEARANCE: AppearanceValues = {
  theme: 'dark',
  wallpaper: 'flow',
  customImage: null,
  dim: 25,
  blur: 0
}

const STORAGE_KEY = 'velo.appearance.v1'

function load(): AppearanceValues {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_APPEARANCE
    const parsed = JSON.parse(raw) as Partial<AppearanceValues>
    const merged = { ...DEFAULT_APPEARANCE, ...parsed }
    if (merged.wallpaper === 'custom' && !merged.customImage) merged.wallpaper = 'flow'
    if (merged.theme !== 'system' && merged.theme !== 'light' && merged.theme !== 'dark') merged.theme = 'dark'
    merged.dim = Math.min(80, Math.max(0, Number(merged.dim) || 0))
    merged.blur = Math.min(20, Math.max(0, Number(merged.blur) || 0))
    return merged
  } catch {
    return DEFAULT_APPEARANCE
  }
}

/** Returns false when storage is full or unavailable; the change still applies until restart. */
function save(values: AppearanceValues): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(values))
    return true
  } catch {
    return false
  }
}

interface AppearanceState extends AppearanceValues {
  setTheme: (theme: ThemeChoice) => boolean
  setWallpaper: (wallpaper: AppearanceValues['wallpaper']) => boolean
  setCustomImage: (dataUrl: string) => boolean
  removeCustomImage: () => boolean
  setDim: (dim: number) => boolean
  setBlur: (blur: number) => boolean
  reset: () => boolean
}

const pick = (state: AppearanceState): AppearanceValues => ({
  theme: state.theme,
  wallpaper: state.wallpaper,
  customImage: state.customImage,
  dim: state.dim,
  blur: state.blur
})

let pendingSave = 0

export const useAppearanceStore = create<AppearanceState>()((set, get) => {
  const apply = (patch: Partial<AppearanceValues>): boolean => {
    window.clearTimeout(pendingSave)
    set(patch)
    return save(pick(get()))
  }
  // Sliders fire on every step; write the (large) image back to storage once they settle.
  const applySoon = (patch: Partial<AppearanceValues>): boolean => {
    set(patch)
    window.clearTimeout(pendingSave)
    pendingSave = window.setTimeout(() => save(pick(get())), 300)
    return true
  }
  return {
    ...load(),
    setTheme: (theme) => apply({ theme }),
    setWallpaper: (wallpaper) => apply({ wallpaper }),
    setCustomImage: (customImage) => apply({ customImage, wallpaper: 'custom' }),
    removeCustomImage: () => apply({ customImage: null, wallpaper: get().wallpaper === 'custom' ? 'flow' : get().wallpaper }),
    setDim: (dim) => applySoon({ dim }),
    setBlur: (blur) => applySoon({ blur }),
    reset: () => apply({ ...DEFAULT_APPEARANCE, theme: get().theme })
  }
})

// Another VELO window changed the background: follow it.
window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY) useAppearanceStore.setState(load())
})
