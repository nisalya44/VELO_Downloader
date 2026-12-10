import type { MediaDetectionSnapshot } from './media'
/**
 * Browser model shared by the trusted UI and the main-process TabManager.
 * The main process owns all tab state; the UI only displays it and sends commands.
 */
export const MAX_TABS = 30

export interface TabState {
  id: string
  /** Page title, the site name while loading, or "New Tab" before the first navigation. */
  title: string
  /** Current address. Empty for a new tab that is still showing the VELO start page. */
  url: string
  /** Validated website favicon URL, or null when unavailable. */
  faviconUrl: string | null
  /** False while the tab shows the VELO start page (no website view exists yet). */
  hasPage: boolean
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  /** The page's renderer process crashed; reload to recover. */
  crashed: boolean
  /** Pinned tabs sit first and are skipped by "close other tabs" and "close tabs to the right". */
  pinned: boolean
  /** Sound is off for this tab's website. */
  muted: boolean
}

export interface BrowserState {
  tabs: TabState[]
  activeTabId: string
  /** A page is showing HTML5 fullscreen video. */
  fullscreen: boolean
}

/** Things the main process asks the trusted UI to do (for example when a website page has keyboard focus). */
export type UiCommand = 'focus-address' | 'open-downloads' | 'open-history' | 'open-settings' | 'show-browser'

export type BrowserEvent =
  | { type: 'state'; state: BrowserState }
  | { type: 'media-state'; snapshot: MediaDetectionSnapshot }
  | { type: 'notice'; text: string }
  | { type: 'command'; command: UiCommand }

/** Browser API exposed to the trusted UI as window.velo.browser. */
export interface BrowserApi {
  getState(): Promise<BrowserState>
  getMediaSnapshot(tabId: string): Promise<MediaDetectionSnapshot | null>
  newTab(input?: string): void
  closeTab(tabId: string): void
  activateTab(tabId: string): void
  /** Shows the right-click menu of one tab. */
  showTabMenu(tabId: string): void
  /** Navigates the active tab. The main process decides whether the text is an address, a search or blocked. */
  navigate(input: string): void
  goBack(): void
  goForward(): void
  reload(): void
  stop(): void
  /** Returns the active tab to VELO's start page, closing its website. */
  showStartPage(): void
  /** Subscribes to browser events. Returns an unsubscribe function. */
  onEvent(listener: (event: BrowserEvent) => void): () => void
}