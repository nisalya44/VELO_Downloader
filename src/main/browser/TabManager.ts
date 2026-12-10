import { PAGE_CAPTION_SCRIPT, parsePageCaptions, type PageCaption } from '../extractor/captions.ts'
import { HTML5_MEDIA_ISOLATED_WORLD_ID } from '../media/html5MediaInspection.ts'
import { isYouTubePage } from '../detection/adDetection.ts'
import { PAGE_IMAGE_SCRIPT, PAGE_IMAGES_ISOLATED_WORLD_ID } from '../images/pageImages.ts'
import { randomUUID } from 'node:crypto'
import { app, WebContentsView, type Input, type Session, type WebContents } from 'electron'
import { MAX_TABS, type BrowserEvent, type BrowserState, type TabState } from '@shared/browser'
import type { PageBounds } from '@shared/types'
import type { MediaDetectionSnapshot } from '@shared/media'
import type { LayoutController } from '../window/LayoutController'
import type { InterceptedDownload } from './browserSession'
import {
  PopupThrottle,
  isAllowedFrameNavigation,
  nextActiveAfterClose,
  pinnedFirst,
  shouldOpenPopupAsTab,
  tabsToClose
} from './browserRules'
import { getRendererCrashTransition } from './rendererCrash'
import { PopupSink } from './PopupSink'
import { selectFaviconUrl } from './favicon'
import { checkGoogleAccountsNavigation } from './googleAuth'
import { resolveAddressInput } from './UrlPolicy'
import {
  isNewMainFrameDocumentNavigation,
  type MediaCandidateInput,
  type MediaDetectionCoordinator
} from '../media/MediaDetectionCoordinator'
import type { Html5MediaDetector } from '../media/Html5MediaDetector'
import type { EmbeddedStreamingActivityInput } from '../media/NetworkMediaDetector'

/** What the TabManager needs from the application window. AppWindow implements this. */
export interface BrowserHost {
  addView(view: WebContentsView): void
  removeView(view: WebContentsView): void
  getContentSize(): { width: number; height: number }
  setFullScreen(flag: boolean): void
  sendToUi(event: BrowserEvent): void
  focusUi(): void
  onContentResized(listener: () => void): void
}

export interface TabManagerOptions {
  host: BrowserHost
  layout: LayoutController
  session: Session
  mediaDetection: MediaDetectionCoordinator
  html5MediaDetector: Html5MediaDetector
  /** Phase 5 connects the download manager here. */
  onDownloadRequested?: (info: InterceptedDownload, tabId: string | null) => void
  /** A tab's page address changed. Used for history. */
  onPageVisited?: (url: string) => void
  onPageTitled?: (url: string, title: string) => void
  /** Ctrl+N / Ctrl+Shift+N while a website has focus: open a new normal or incognito window. */
  onWindowRequested?: (incognito: boolean) => void
}

interface TabRecord {
  id: string
  /** Created on the first navigation. A tab without a view shows the VELO start page in the UI. */
  view: WebContentsView | null
  title: string
  url: string
  faviconUrl: string | null
  loading: boolean
  crashed: boolean
  pinned: boolean
  popupThrottle: PopupThrottle
}

const NOTICE_THROTTLE_MS = 2000
const ERR_ABORTED = -3

const GOOGLE_EMBEDDED_NOTICE =
  "Google doesn't allow sign-in inside embedded browsers. Use the account button to sign in to VELO with Google."

/**
 * Owns every website view. It is the only place that creates or closes them, which keeps
 * their lifecycle (and later the per-tab media detection and download source data) in one spot.
 * Website views are sandboxed, have no preload script and share one persistent session.
 */
export class TabManager {
  private readonly host: BrowserHost
  private readonly layout: LayoutController
  private readonly session: Session
  private readonly mediaDetection: MediaDetectionCoordinator
  private readonly html5MediaDetector: Html5MediaDetector
  private readonly onDownloadRequested: TabManagerOptions['onDownloadRequested']
  private readonly onPageVisited: TabManagerOptions['onPageVisited']
  private readonly onPageTitled: TabManagerOptions['onPageTitled']
  private readonly onWindowRequested: TabManagerOptions['onWindowRequested']
  private readonly tabs = new Map<string, TabRecord>()
  private readonly unsubscribeLayout: () => void
  private activeId: string
  private fullscreenTabId: string | null = null
  /** Host names muted from the tab menu, until VELO closes. */
  private readonly mutedSites = new Set<string>()
  private emitQueued = false
  private disposed = false
  private lastNoticeAt = 0
  private readonly popupSink = new PopupSink()

  constructor(options: TabManagerOptions) {
    this.host = options.host
    this.layout = options.layout
    this.session = options.session
    this.mediaDetection = options.mediaDetection
    this.html5MediaDetector = options.html5MediaDetector
    this.onDownloadRequested = options.onDownloadRequested
    this.onPageVisited = options.onPageVisited
    this.onPageTitled = options.onPageTitled
    this.onWindowRequested = options.onWindowRequested

    const first = this.createRecord()
    this.tabs.set(first.id, first)
    this.activeId = first.id

    this.unsubscribeLayout = this.layout.onPageBoundsChanged(() => this.applyLayout())
    this.host.onContentResized(() => this.applyLayout())
  }

  getState(): BrowserState {
    const tabs: TabState[] = []
    for (const record of this.tabs.values()) tabs.push(this.describe(record))
    return { tabs, activeTabId: this.activeId, fullscreen: this.fullscreenTabId === this.activeId }
  }

  /** Returns a detached media snapshot only for an existing browser tab. */
  getMediaSnapshot(tabId: string): MediaDetectionSnapshot | null {
    if (this.disposed || !this.tabs.has(tabId)) return null

    return this.mediaDetection.getSnapshot(tabId)
  }

  /**
   * The address of the page open in a tab, for trusted main-process services (the extraction
   * engine). The renderer names a tab; it never supplies the URL itself.
   */
  getPageUrlForMainProcess(tabId: string): string | null {
    if (this.disposed) return null
    const record = this.tabs.get(tabId)
    if (!record || record.view === null || record.url === '') return null
    return record.url
  }

  /**
   * Addresses of the frames embedded in a tab's page (iframes, including nested ones).
   * The extraction engine uses them to find embedded video players. Main process only.
   */
  getEmbeddedFrameUrlsForMainProcess(tabId: string): string[] {
    if (this.disposed) return []
    const record = this.tabs.get(tabId)
    if (!record || record.view === null || record.view.webContents.isDestroyed()) return []
    try {
      const main = record.view.webContents.mainFrame
      return main.framesInSubtree.filter((frame) => frame !== main).map((frame) => frame.url)
    } catch {
      return []
    }
  }

  /** http(s) media addresses the browser saw in this tab (playing video, HLS/DASH manifests). Main process only. */
  getDetectedMediaForMainProcess(tabId: string): ReturnType<MediaDetectionCoordinator['listHttpSourcesForMainProcess']> {
    if (this.disposed || !this.tabs.has(tabId)) return []
    return this.mediaDetection.listHttpSourcesForMainProcess(tabId)
  }

  /** Troubleshooting lines about what the detector holds for a tab. Main process only. */
  getDetectionDebugForMainProcess(tabId: string): string[] {
    if (this.disposed || !this.tabs.has(tabId)) return []
    return this.mediaDetection.debugSummaryForMainProcess(tabId)
  }

  /** The longest video length the page's own player reported (works even for blob players). Main process only. */
  getPlayerDurationForMainProcess(tabId: string): number | null {
    if (this.disposed || !this.tabs.has(tabId)) return null
    return this.mediaDetection.longestDurationForMainProcess(tabId)
  }

  /** The page title of a tab, used to name a video the site itself does not title. */
  getPageTitleForMainProcess(tabId: string): string | null {
    if (this.disposed) return null
    const title = this.tabs.get(tabId)?.title.trim() ?? ''
    return title === '' ? null : title.slice(0, 200)
  }

  /** Which tab owns this WebContents? Detection and downloads use this to attribute data to the right tab. */
  tabIdForWebContents(webContentsId: number): string | null {
    for (const record of this.tabs.values()) {
      const view = record.view
      if (view !== null && !view.webContents.isDestroyed() && view.webContents.id === webContentsId) return record.id
    }
    return null
  }

  /** True when this window owns the tab (tab ids are unique across all windows). */
  ownsTab(tabId: string): boolean {
    return !this.disposed && this.tabs.has(tabId)
  }

  newTab(input?: string, options: { activate?: boolean; after?: string } = {}): string | null {
    if (this.disposed) return null
    if (this.tabs.size >= MAX_TABS) {
      this.notice(`Tab limit reached (${MAX_TABS}). Close a tab to open a new one.`)
      return null
    }
    const record = this.createRecord()
    this.tabs.set(record.id, record)
    if (options.after !== undefined) this.moveAfter(record, options.after)
    if (options.activate !== false) this.activeId = record.id
    const blank = input === undefined || input.trim() === ''
    if (!blank) this.navigate(input, record.id)
    this.applyLayout()
    this.scheduleEmit()
    // A new empty tab is for typing an address, so the address bar gets the keyboard straight away.
    if (blank && options.activate !== false) this.focusAddressBar()
    return record.id
  }

  /** Moves the keyboard to VELO's address bar, even when a website currently has focus. */
  private focusAddressBar(): void {
    this.host.focusUi()
    this.host.sendToUi({ type: 'command', command: 'focus-address' })
  }

  activateTab(id: string): void {
    if (this.disposed || !this.tabs.has(id) || this.activeId === id) return
    this.activeId = id
    this.applyLayout()
    this.scheduleEmit()
  }

  closeTab(id: string): void {
    const record = this.tabs.get(id)
    if (this.disposed || !record) return

    const next = nextActiveAfterClose([...this.tabs.keys()], this.activeId, id)
    if (this.fullscreenTabId === id) {
      this.fullscreenTabId = null
      this.host.setFullScreen(false)
    }
    this.destroyView(record)
    this.html5MediaDetector.closeTab(id)
    this.mediaDetection.closeTab(id)
    this.tabs.delete(id)

    if (next === null) {
      // The window always keeps one tab, like other browsers.
      const fresh = this.createRecord()
      this.tabs.set(fresh.id, fresh)
      this.activeId = fresh.id
      this.focusAddressBar()
    } else {
      this.activeId = next
    }
    this.applyLayout()
    this.scheduleEmit()
  }

  /** What the right-click menu of a tab needs to know. Null when the tab is gone. */
  getTabMenuState(id: string): {
    pinned: boolean
    muted: boolean
    canReload: boolean
    canMute: boolean
    canAdd: boolean
    canCloseOthers: boolean
    canCloseRight: boolean
  } | null {
    const record = this.tabs.get(id)
    if (this.disposed || !record) return null
    const order = [...this.tabs.values()]
    return {
      pinned: record.pinned,
      muted: this.isMuted(record),
      canReload: record.view !== null,
      canMute: this.siteOf(record) !== null,
      canAdd: this.tabs.size < MAX_TABS,
      canCloseOthers: tabsToClose(order, id, 'others').length > 0,
      canCloseRight: tabsToClose(order, id, 'right').length > 0
    }
  }

  newTabToTheRight(id: string): void {
    if (this.tabs.has(id)) this.newTab(undefined, { after: id })
  }

  duplicateTab(id: string): void {
    const source = this.tabs.get(id)
    if (source) this.newTab(source.url === '' ? undefined : source.url, { after: id })
  }

  reloadTab(id: string): void {
    const record = this.tabs.get(id)
    const view = record?.view
    if (this.disposed || !record || !view || view.webContents.isDestroyed()) return
    record.crashed = false
    view.webContents.reload()
    this.scheduleEmit()
  }

  togglePinned(id: string): void {
    const record = this.tabs.get(id)
    if (this.disposed || !record) return
    record.pinned = !record.pinned
    this.reorder(pinnedFirst([...this.tabs.values()]))
  }

  /** Mutes or unmutes every tab showing the same website as this one. */
  toggleSiteMuted(id: string): void {
    const record = this.tabs.get(id)
    const site = record ? this.siteOf(record) : null
    if (this.disposed || site === null) return
    if (!this.mutedSites.delete(site)) this.mutedSites.add(site)
    for (const tab of this.tabs.values()) this.applyMute(tab)
    this.scheduleEmit()
  }

  closeOtherTabs(id: string): void {
    const closing = tabsToClose([...this.tabs.values()], id, 'others')
    this.activateTab(id)
    for (const other of closing) this.closeTab(other)
  }

  closeTabsToTheRight(id: string): void {
    const closing = tabsToClose([...this.tabs.values()], id, 'right')
    if (closing.includes(this.activeId)) this.activateTab(id)
    for (const other of closing) this.closeTab(other)
  }

  private siteOf(record: TabRecord): string | null {
    try {
      return new URL(record.url).hostname || null
    } catch {
      return null
    }
  }

  private isMuted(record: TabRecord): boolean {
    const site = this.siteOf(record)
    return site !== null && this.mutedSites.has(site)
  }

  private applyMute(record: TabRecord): void {
    const view = record.view
    if (view !== null && !view.webContents.isDestroyed()) view.webContents.setAudioMuted(this.isMuted(record))
  }

  /** Puts a tab right after another one, but never in among the pinned tabs. */
  private moveAfter(record: TabRecord, afterId: string): void {
    const order = [...this.tabs.values()].filter((tab) => tab !== record)
    const index = order.findIndex((tab) => tab.id === afterId)
    if (index === -1) return
    const pinnedCount = order.filter((tab) => tab.pinned).length
    order.splice(Math.max(index + 1, pinnedCount), 0, record)
    this.reorder(order)
  }

  /** The map's insertion order is the order of the tab strip. */
  private reorder(order: readonly TabRecord[]): void {
    this.tabs.clear()
    for (const tab of order) this.tabs.set(tab.id, tab)
    this.scheduleEmit()
  }

  /** Navigates a tab. The text can be an address, a search, or something blocked by the URL policy. */
  navigate(input: string, tabId: string = this.activeId): void {
    const record = this.tabs.get(tabId)
    if (this.disposed || !record) return

    const resolved = resolveAddressInput(input)
    if (resolved.kind === 'blocked') {
      this.notice(resolved.reason)
      return
    }
    // Google refuses sign-in inside embedded browsers, so its sign-in pages are not opened in a tab.
    if (checkGoogleAccountsNavigation(resolved.url) !== 'not-google') {
      this.notice(GOOGLE_EMBEDDED_NOTICE)
      return
    }
    const view = this.ensureView(record)
    record.crashed = false
    record.title = ''
    record.url = resolved.url
    record.faviconUrl = null
    view.webContents.loadURL(resolved.url).catch(() => {
      // Failures (offline, DNS, superseded navigation) are reported through did-fail-load.
    })
    this.applyLayout()
    this.scheduleEmit()
  }

  goBack(): void {
    const contents = this.activeContents()
    if (contents?.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
  }

  goForward(): void {
    const contents = this.activeContents()
    if (contents?.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
  }

  reload(): void {
    const record = this.tabs.get(this.activeId)
    const contents = this.activeContents()
    if (!record || !contents) return
    record.crashed = false
    contents.reload()
    this.scheduleEmit()
  }

  stop(): void {
    this.activeContents()?.stop()
  }

  /**
   * Returns a tab to VELO's start page: its website is closed (with its back/forward history)
   * and the tab shows the start page, just like a new tab.
   */
  showStartPage(tabId: string = this.activeId): void {
    const record = this.tabs.get(tabId)
    if (this.disposed || !record) return
    if (this.fullscreenTabId === tabId) {
      this.fullscreenTabId = null
      this.host.setFullScreen(false)
    }
    this.destroyView(record)
    this.html5MediaDetector.closeTab(tabId)
    this.mediaDetection.closeTab(tabId)
    this.mediaDetection.registerTab(tabId)
    const mediaSnapshot = this.mediaDetection.getSnapshot(tabId)
    if (mediaSnapshot) this.host.sendToUi({ type: 'media-state', snapshot: mediaSnapshot })
    record.title = ''
    record.url = ''
    record.faviconUrl = null
    record.crashed = false
    this.applyLayout()
    this.scheduleEmit()
  }

  /** Called by the session when a page tries to download a file. Phase 3 refuses; Phase 5 will accept. */
  /** Adds a sanitized network-media observation to its owning browser tab. */
  handleMediaRequest(
    candidate: MediaCandidateInput,
    webContentsId: number | null
  ): void {
    if (this.disposed || webContentsId === null) return

    const tabId = this.tabIdForWebContents(webContentsId)
    if (tabId === null) return

    const previous = this.mediaDetection.getSnapshot(tabId)
    if (!previous) return

    const next = this.mediaDetection.addCandidate(
      tabId,
      previous.generation,
      candidate
    )

    if (!next || next.revision === previous.revision) return

    this.host.sendToUi({
      type: 'media-state',
      snapshot: next
    })
  }
  handleCaptionRequest(url: string, webContentsId: number | null): void {
    if (this.disposed || webContentsId === null) return
    const tabId = this.tabIdForWebContents(webContentsId)
    if (tabId !== null) this.mediaDetection.addCaptionUrlForMainProcess(tabId, url)
  }

  /** Caption files of the open page: its video tracks first, then files the player requested. */
  async getPageCaptionsForMainProcess(tabId: string): Promise<PageCaption[]> {
    if (this.disposed) return []
    const record = this.tabs.get(tabId)
    if (!record) return []
    let tracks: PageCaption[] = []
    try {
      if (record.view !== null && !record.view.webContents.isDestroyed()) {
        tracks = parsePageCaptions(
          await record.view.webContents.executeJavaScriptInIsolatedWorld(HTML5_MEDIA_ISOLATED_WORLD_ID, [
            { code: PAGE_CAPTION_SCRIPT }
          ])
        )
      }
    } catch {
      // The page is navigating or crashed: the requested files are still known.
    }
    const requested = this.mediaDetection
      .listCaptionUrlsForMainProcess(tabId)
      .map((url) => ({ url, lang: null, label: null, mediaUrl: null }))
    return [...tracks, ...requested]
  }

  /**
   * The pictures of the open page (images, responsive variants, background and poster pictures),
   * read by a fixed script in an isolated world. The result is untrusted: the image service validates it.
   * Main process only.
   */
  async getPageImagesForMainProcess(tabId: string): Promise<unknown> {
    if (this.disposed) return []
    const record = this.tabs.get(tabId)
    if (!record || record.view === null || record.view.webContents.isDestroyed()) return []
    try {
      return await record.view.webContents.executeJavaScriptInIsolatedWorld(PAGE_IMAGES_ISOLATED_WORLD_ID, [
        { code: PAGE_IMAGE_SCRIPT }
      ])
    } catch {
      // The page is navigating or crashed: nothing to list right now.
      return []
    }
  }

  /** Records sanitized embedded-player activity for its owning tab. */
  handleStreamingActivity(
    activity: EmbeddedStreamingActivityInput,
    webContentsId: number | null
  ): void {
    if (this.disposed || webContentsId === null) return

    const tabId = this.tabIdForWebContents(webContentsId)
    if (tabId === null) return

    const previous = this.mediaDetection.getSnapshot(tabId)
    if (!previous) return

    const next = this.mediaDetection.recordEmbeddedStreamingActivity(
      tabId,
      previous.generation,
      activity.frameId,
      activity.provider
    )

    if (!next || next.revision === previous.revision) return

    this.host.sendToUi({
      type: 'media-state',
      snapshot: next
    })
  }
  handleInterceptedDownload(info: InterceptedDownload, webContentsId: number | null): void {
    const tabId = webContentsId === null ? null : this.tabIdForWebContents(webContentsId)
    this.onDownloadRequested?.(info, tabId)
    this.notice('This page tried to download a file. The download manager arrives in Phase 5, so nothing was saved.')
  }

  /** Closes every website view. Safe to call more than once. */
  disposeAll(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribeLayout()
    this.popupSink.disposeAll()
    if (this.fullscreenTabId !== null) {
      this.fullscreenTabId = null
      this.host.setFullScreen(false)
    }
    for (const record of this.tabs.values()) {
      this.destroyView(record)
      this.html5MediaDetector.closeTab(record.id)
      this.mediaDetection.closeTab(record.id)
    }
    this.tabs.clear()
  }

  // ---------------------------------------------------------------- internals

  private createRecord(): TabRecord {
    const id = randomUUID()
    this.mediaDetection.registerTab(id)

    return {
      id,
      view: null,
      title: '',
      url: '',
      faviconUrl: null,
      loading: false,
      crashed: false,
      pinned: false,
      popupThrottle: new PopupThrottle()
    }
  }

  private describe(record: TabRecord): TabState {
    const contents = record.view !== null && !record.view.webContents.isDestroyed() ? record.view.webContents : null
    return {
      id: record.id,
      title: this.titleFor(record),
      url: record.url,
      faviconUrl: record.faviconUrl,
      hasPage: record.view !== null,
      loading: record.loading,
      canGoBack: contents?.navigationHistory.canGoBack() ?? false,
      canGoForward: contents?.navigationHistory.canGoForward() ?? false,
      crashed: record.crashed,
      pinned: record.pinned,
      muted: this.isMuted(record)
    }
  }

  private titleFor(record: TabRecord): string {
    if (record.title.trim() !== '') return record.title
    if (record.url === '') return 'New Tab'
    try {
      return new URL(record.url).hostname || 'Loading...'
    } catch {
      return 'Loading...'
    }
  }

  private activeContents(): WebContents | null {
    const view = this.tabs.get(this.activeId)?.view
    return view && !view.webContents.isDestroyed() ? view.webContents : null
  }

  private ensureView(record: TabRecord): WebContentsView {
    if (record.view !== null) return record.view

    const view = new WebContentsView({
      webPreferences: {
        session: this.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        safeDialogs: true,
        spellcheck: false,
        devTools: !app.isPackaged
      }
    })
    view.setBackgroundColor('#FFFFFF')
    // Round the website's corners so it sits inside VELO's rounded stage.
    view.setBorderRadius(12)
    view.setVisible(false)
    record.view = view
    this.wireContents(record, view)
    this.host.addView(view)
    return view
  }

  private wireContents(record: TabRecord, view: WebContentsView): void {
    const contents = view.webContents
    const live = (): boolean => record.view === view && !this.disposed
    const change = (update: () => void): void => {
      if (!live()) return
      update()
      this.scheduleEmit()
    }

    const inspectMedia = (): void => {
      if (!live()) return
      this.html5MediaDetector.scheduleInspection(record.id, contents)
    }

    contents.on('did-start-navigation', (details) => {
      if (!live()) return

      if (!isNewMainFrameDocumentNavigation(details)) {
        if (details.isMainFrame || details.isSameDocument) return

        const frame = details.frame

        if (
          !frame ||
          !Number.isSafeInteger(frame.processId) ||
          !Number.isSafeInteger(frame.routingId)
        ) {
          return
        }

        const frameId = `${frame.processId}:${frame.routingId}`
        const previous = this.mediaDetection.getSnapshot(record.id)

        if (!previous) return

        const mediaSnapshot = this.mediaDetection.clearFrameCandidates(
          record.id,
          previous.generation,
          frameId
        )

        if (mediaSnapshot && mediaSnapshot.revision !== previous.revision) {
          this.host.sendToUi({
            type: 'media-state',
            snapshot: mediaSnapshot
          })
        }

        return
      }

      this.html5MediaDetector.invalidateTab(record.id)

      const mediaSnapshot = this.mediaDetection.beginDocumentNavigation(record.id)

      if (mediaSnapshot) {
        this.host.sendToUi({
          type: 'media-state',
          snapshot: mediaSnapshot
        })
      }
    })

    contents.on('page-title-updated', (_event, title) =>
      change(() => {
        record.title = title
        this.onPageTitled?.(contents.getURL(), title)
      })
    )
    contents.on('page-favicon-updated', (_event, favicons) =>
      change(() => (record.faviconUrl = selectFaviconUrl(favicons)))
    )
    contents.on('did-start-loading', () => change(() => (record.loading = true)))
    contents.on('did-stop-loading', () =>
      change(() => {
        record.loading = false
        record.url = contents.getURL() || record.url
        inspectMedia()
      })
    )

    contents.on('media-started-playing', inspectMedia)
    // YouTube swaps between ads and the video without any play or pause event, so look regularly.
    const adWatch = setInterval(() => {
      if (live() && !contents.isDestroyed() && isYouTubePage(contents.getURL())) inspectMedia()
    }, 2000)
    contents.once('destroyed', () => clearInterval(adWatch))
    contents.on('media-paused', inspectMedia)
    contents.on('did-navigate', (_event, url) =>
      change(() => {
        record.url = url
        record.crashed = false
        record.faviconUrl = null
        this.applyMute(record)
        this.onPageVisited?.(url)
      })
    )
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) {
        change(() => {
          record.url = url
          this.onPageVisited?.(url)
        })
      }
    })
    contents.on('did-fail-load', (_event, errorCode, _description, _url, isMainFrame) => {
      if (isMainFrame && errorCode !== ERR_ABORTED) change(() => (record.loading = false))
    })
    contents.on('render-process-gone', (_event, details) => {
      if (!live()) return

      this.html5MediaDetector.invalidateTab(record.id)

      const mediaSnapshot = this.mediaDetection.invalidateDocument(record.id)

      if (mediaSnapshot) {
        this.host.sendToUi({
          type: 'media-state',
          snapshot: mediaSnapshot
        })
      }

      const transition = getRendererCrashTransition(record.id, this.fullscreenTabId)

      record.crashed = transition.crashed
      record.loading = transition.loading

      if (transition.exitFullscreen) {
        this.fullscreenTabId = null
        this.host.setFullScreen(false)
        this.applyLayout()
      }

      console.warn(
        `[VELO] Browser tab renderer exited (${details.reason}, exit code ${details.exitCode}).`
      )

      this.scheduleEmit()
      this.notice('This page stopped unexpectedly. Select Reload to try again.')
    })

    // Websites may only open http and https pages (see browserRules). This covers links,
    // scripts, server redirects and every sub-frame.
    const veto = (details: { url: string; isMainFrame: boolean; preventDefault: () => void }): void => {
      if (checkGoogleAccountsNavigation(details.url) !== 'not-google') {
        details.preventDefault()
        this.notice(GOOGLE_EMBEDDED_NOTICE)
        return
      }

      if (isAllowedFrameNavigation(details.url, details.isMainFrame)) return
      details.preventDefault()
      this.notice('Blocked a navigation to an address VELO does not open.')
    }
    contents.on('will-navigate', veto)
    contents.on('will-frame-navigate', veto)
    contents.on('will-redirect', veto)

    // Pop-ups become tabs, but only a few at a time per page.
    contents.setWindowOpenHandler((details) => {
      if (checkGoogleAccountsNavigation(details.url) !== 'not-google') {
        this.notice(GOOGLE_EMBEDDED_NOTICE)
        return { action: 'deny' }
      }

      if (!shouldOpenPopupAsTab(details.url, contents.getURL())) {
        this.notice('Blocked a pop-up from another website.')
        // Give the page an invisible, inert window so its ad script keeps working.
        return this.popupSink.response()
      }

      if (record.popupThrottle.allow(Date.now())) {
        this.newTab(details.url, { activate: details.disposition !== 'background-tab' })
      } else {
        this.notice('A page tried to open many tabs. The extra ones were blocked.')
      }
      return { action: 'deny' }
    })

    contents.on('did-create-window', (win) => this.popupSink.adopt(win))

    contents.on('enter-html-full-screen', () => {
      if (!live()) return
      this.fullscreenTabId = record.id
      this.host.setFullScreen(true)
      this.applyLayout()
      this.scheduleEmit()
    })
    contents.on('leave-html-full-screen', () => {
      if (!live() || this.fullscreenTabId !== record.id) return
      this.fullscreenTabId = null
      this.host.setFullScreen(false)
      this.applyLayout()
      this.scheduleEmit()
    })

    // Keyboard shortcuts must also work while a website has focus.
    contents.on('before-input-event', (event, input) => {
      if (live() && this.handleShortcut(input, record, contents)) event.preventDefault()
    })
  }

  private handleShortcut(input: Input, record: TabRecord, contents: WebContents): boolean {
    if (input.type !== 'keyDown') return false
    const key = input.key.toLowerCase()

    if (input.control && !input.alt && !input.shift) {
      if (key === 't') this.newTab()
      else if (key === 'w') this.closeTab(record.id)
      else if (key === 'l') {
        this.focusAddressBar()
      } else if (key === 'j') {
        this.host.sendToUi({ type: 'command', command: 'open-downloads' })
      } else if (key === 'h') {
        this.host.sendToUi({ type: 'command', command: 'open-history' })
      } else if (key === 'n') this.onWindowRequested?.(false)
      else if (key === 'r') this.reload()
      else return false
      return true
    }
    if (input.control && input.shift && !input.alt && key === 'n') {
      this.onWindowRequested?.(true)
      return true
    }
    // Ctrl+Shift+Delete: delete browsing data (the History page holds the clear buttons).
    if (input.control && input.shift && !input.alt && key === 'delete') {
      this.host.sendToUi({ type: 'command', command: 'open-history' })
      return true
    }
    if (key === 'f5' && !input.control && !input.alt) {
      this.reload()
      return true
    }
    if (input.alt && !input.control && !input.shift && (key === 'arrowleft' || key === 'arrowright')) {
      if (key === 'arrowleft') this.goBack()
      else this.goForward()
      return true
    }

    if (!app.isPackaged && input.control && input.shift && key === 'i') {
      contents.toggleDevTools()
      return true
    }
    return false
  }

  /** Shows the active tab's view inside the page slot (or full window for fullscreen video). */
  private applyLayout(): void {
    if (this.disposed) return
    for (const record of this.tabs.values()) {
      const view = record.view
      if (view === null) continue
      if (record.id !== this.activeId) {
        view.setVisible(false)
        continue
      }
      let bounds: PageBounds
      if (this.fullscreenTabId === record.id) {
        const size = this.host.getContentSize()
        bounds = { x: 0, y: 0, width: size.width, height: size.height }
      } else {
        bounds = this.layout.getPageBounds()
      }
      const usable = bounds.width > 0 && bounds.height > 0
      view.setVisible(usable)
      if (usable) view.setBounds(bounds)
    }
  }

  private destroyView(record: TabRecord): void {
    const view = record.view
    if (view === null) return
    record.view = null
    record.loading = false
    try {
      this.host.removeView(view)
    } catch {
      // the window is already gone
    }
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }

  private scheduleEmit(): void {
    if (this.emitQueued || this.disposed) return
    this.emitQueued = true
    queueMicrotask(() => {
      this.emitQueued = false
      if (!this.disposed) this.host.sendToUi({ type: 'state', state: this.getState() })
    })
  }

  private notice(text: string): void {
    const now = Date.now()
    if (now - this.lastNoticeAt < NOTICE_THROTTLE_MS) return
    this.lastNoticeAt = now
    this.host.sendToUi({ type: 'notice', text })
  }
}