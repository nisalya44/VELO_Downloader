import { create } from 'zustand'
import { SPEED_DIAL_LIMIT, siteKey, type SpeedDialSite } from '../lib/speedDial'
import { isIncognitoWindow } from '../lib/windowMode'
import { useTabsStore } from './tabsStore'

const STORAGE_KEY = 'velo.speedDial.v1'

const site = (name: string, url: string): SpeedDialSite => ({ id: url, name, url, icon: null })

/** Seven to start with, leaving one free slot so "Add a site" is visible from day one. */
export const DEFAULT_SITES: SpeedDialSite[] = [
  site('YouTube', 'https://www.youtube.com/'),
  site('Vimeo', 'https://vimeo.com/'),
  site('SoundCloud', 'https://soundcloud.com/'),
  site('Twitch', 'https://www.twitch.tv/'),
  site('Dailymotion', 'https://www.dailymotion.com/'),
  site('Reddit', 'https://www.reddit.com/'),
  site('Internet Archive', 'https://archive.org/')
]

function load(): SpeedDialSite[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === null) return DEFAULT_SITES
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_SITES
    return parsed
      .filter(
        (s): s is SpeedDialSite =>
          typeof s === 'object' && s !== null && typeof s.id === 'string' && typeof s.name === 'string' && typeof s.url === 'string' && /^https?:\/\//i.test(s.url)
      )
      .map((s) => ({ ...s, icon: typeof s.icon === 'string' && /^https?:\/\//i.test(s.icon) ? s.icon : null }))
      .slice(0, SPEED_DIAL_LIMIT)
  } catch {
    return DEFAULT_SITES
  }
}

function save(sites: SpeedDialSite[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sites))
  } catch {
    // Not fatal: the list still works until VELO restarts.
  }
}

export type AddResult = { ok: true } | { ok: false; reason: string }

interface SpeedDialState {
  sites: SpeedDialSite[]
  add: (name: string, url: string) => AddResult
  remove: (id: string) => SpeedDialSite | null
  restore: (removed: SpeedDialSite, index: number) => void
  learnIcon: (url: string, icon: string) => void
  resetToDefaults: () => void
}

export const useSpeedDialStore = create<SpeedDialState>()((set, get) => {
  const commit = (sites: SpeedDialSite[]): void => {
    set({ sites })
    save(sites)
  }
  return {
    sites: load(),
    add: (name, url) => {
      const { sites } = get()
      if (sites.length >= SPEED_DIAL_LIMIT) return { ok: false, reason: `You can add up to ${SPEED_DIAL_LIMIT} sites. Remove one first.` }
      const key = siteKey(url)
      if (key !== null && sites.some((s) => siteKey(s.url) === key)) return { ok: false, reason: 'That site is already in your speed dial.' }
      commit([...sites, { id: `${Date.now()}-${url}`, name, url, icon: null }])
      return { ok: true }
    },
    remove: (id) => {
      const removed = get().sites.find((s) => s.id === id) ?? null
      if (removed) commit(get().sites.filter((s) => s.id !== id))
      return removed
    },
    restore: (removed, index) => {
      const sites = get().sites
      if (sites.length >= SPEED_DIAL_LIMIT || sites.some((s) => s.id === removed.id)) return
      const next = [...sites]
      next.splice(Math.min(index, next.length), 0, removed)
      commit(next)
    },
    learnIcon: (url, icon) => {
      const key = siteKey(url)
      if (key === null) return
      let changed = false
      const next = get().sites.map((s) => {
        if (siteKey(s.url) !== key || s.icon === icon) return s
        changed = true
        return { ...s, icon }
      })
      if (changed) commit(next)
    },
    resetToDefaults: () => commit(DEFAULT_SITES)
  }
})

// When a tab shows a speed dial site, keep the icon that site declared so the tile shows its real logo.
useTabsStore.subscribe((state) => {
  // Incognito tabs leave nothing behind, not even an icon.
  if (isIncognitoWindow) return
  for (const tab of state.tabs) {
    if (tab.faviconUrl && tab.url) useSpeedDialStore.getState().learnIcon(tab.url, tab.faviconUrl)
  }
})

// Another VELO window changed the list: follow it.
window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY) useSpeedDialStore.setState({ sites: load() })
})
