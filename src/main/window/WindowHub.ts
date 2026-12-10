import type { WebContents } from 'electron'
import type { AccountState } from '@shared/account'
import type { DownloadItemView } from '@shared/downloads'
import type { ScheduleState } from '@shared/schedule'
import type { TabManager } from '../browser/TabManager'
import type { AppWindow } from './AppWindow'

/** One VELO window: its UI, the tabs it owns, and whether it is incognito. */
export interface WindowContext {
  window: AppWindow
  tabs: TabManager
  incognito: boolean
  /** When this window last had focus (used to pick a window when no sender is known). */
  focusedAt: number
}

/** The tab questions the extractor and image tools ask. They are routed to whichever window owns the tab. */
export type TabLookup = Pick<
  TabManager,
  | 'getPageUrlForMainProcess'
  | 'getDetectedMediaForMainProcess'
  | 'getEmbeddedFrameUrlsForMainProcess'
  | 'getPlayerDurationForMainProcess'
  | 'getDetectionDebugForMainProcess'
  | 'getPageTitleForMainProcess'
  | 'getPageCaptionsForMainProcess'
  | 'getPageImagesForMainProcess'
>

/**
 * Every open VELO window, normal and incognito. IPC handlers ask it which window a message came
 * from, so each window's UI only ever drives its own tabs. Things that belong to the whole app
 * (downloads, the Google account) are sent to every window.
 */
export class WindowHub {
  private contexts: WindowContext[] = []
  private readonly incognitoGoneListeners = new Set<() => void>()

  constructor(private readonly create: (incognito: boolean) => WindowContext) {}

  /** Opens a new window and shows it once its UI has painted. */
  open(incognito: boolean): WindowContext {
    const context = this.create(incognito)
    context.focusedAt = Date.now()
    this.contexts.push(context)

    context.window.onWindowFocused(() => {
      context.focusedAt = Date.now()
    })
    context.window.onWindowClosed(() => {
      this.contexts = this.contexts.filter((item) => item !== context)
      context.tabs.disposeAll()
      if (context.incognito && !this.contexts.some((item) => item.incognito)) {
        for (const listener of this.incognitoGoneListeners) listener()
      }
    })

    context.window.open()
    return context
  }

  count(): number {
    return this.contexts.length
  }

  all(): readonly WindowContext[] {
    return this.contexts
  }

  /**
   * The window whose trusted UI view sent this message. A window's detection window counts as its
   * UI, so it reads and drives the same tabs and media as the window it was opened from.
   */
  contextForSender(sender: WebContents): WindowContext | null {
    return (
      this.contexts.find((item) => item.window.isUiSender(sender) || item.window.isDetectionPopoutSender(sender)) ??
      null
    )
  }

  /** The window whose three-dots menu view sent this message. */
  contextForMenuSender(sender: WebContents): WindowContext | null {
    return this.contexts.find((item) => item.window.appMenu.isMenuSender(sender)) ?? null
  }

  contextForTab(tabId: string): WindowContext | null {
    return this.contexts.find((item) => item.tabs.ownsTab(tabId)) ?? null
  }

  /** The tabs that hold this website WebContents, if any window does. */
  tabsForWebContents(webContentsId: number): TabManager | null {
    return this.contexts.find((item) => item.tabs.tabIdForWebContents(webContentsId) !== null)?.tabs ?? null
  }

  /** The most recently focused window of the given kind. */
  latest(incognito: boolean): WindowContext | null {
    let best: WindowContext | null = null
    for (const item of this.contexts) {
      if (item.incognito !== incognito) continue
      if (best === null || item.focusedAt > best.focusedAt) best = item
    }
    return best
  }

  /** Brings VELO forward (a second launch of VELO lands here). */
  focus(): void {
    const target = this.latest(false) ?? this.contexts[0]
    target?.window.focus()
  }

  /** Runs when the last incognito window has closed (its session data is then wiped). */
  onIncognitoGone(listener: () => void): void {
    this.incognitoGoneListeners.add(listener)
  }

  // ---- The surface the IPC handlers use -------------------------------------------------

  /** True for the trusted UI view of any VELO window. */
  isUiSender(sender: WebContents): boolean {
    return this.contextForSender(sender) !== null
  }

  sendDownloadItems(items: DownloadItemView[]): void {
    for (const item of this.contexts) item.window.sendDownloadItems(items)
  }

  sendScheduleState(state: ScheduleState): void {
    for (const item of this.contexts) item.window.sendScheduleState(state)
  }

  sendAccountState(state: AccountState): void {
    for (const item of this.contexts) item.window.sendAccountState(state)
  }

  /** Tab questions, answered by whichever window owns the tab. */
  readonly tabLookup: TabLookup = {
    getPageUrlForMainProcess: (tabId) => this.tabsFor(tabId).getPageUrlForMainProcess(tabId),
    getDetectedMediaForMainProcess: (tabId) => this.tabsFor(tabId).getDetectedMediaForMainProcess(tabId),
    getEmbeddedFrameUrlsForMainProcess: (tabId) => this.tabsFor(tabId).getEmbeddedFrameUrlsForMainProcess(tabId),
    getPlayerDurationForMainProcess: (tabId) => this.tabsFor(tabId).getPlayerDurationForMainProcess(tabId),
    getDetectionDebugForMainProcess: (tabId) => this.tabsFor(tabId).getDetectionDebugForMainProcess(tabId),
    getPageTitleForMainProcess: (tabId) => this.tabsFor(tabId).getPageTitleForMainProcess(tabId),
    getPageCaptionsForMainProcess: (tabId) => this.tabsFor(tabId).getPageCaptionsForMainProcess(tabId),
    getPageImagesForMainProcess: (tabId) => this.tabsFor(tabId).getPageImagesForMainProcess(tabId)
  }

  /** Releases every window's tabs (shutdown). */
  disposeAllTabs(): void {
    for (const item of this.contexts) item.tabs.disposeAll()
  }

  disposeAllWindows(): void {
    for (const item of [...this.contexts]) item.window.dispose()
    this.contexts = []
  }

  /** The owner of the tab; an unknown tab goes to any window, which answers "no such tab". */
  private tabsFor(tabId: string): TabManager {
    const owner = this.contextForTab(tabId) ?? this.contexts[0]
    if (!owner) throw new Error('No VELO window is open')
    return owner.tabs
  }
}
