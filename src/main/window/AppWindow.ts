import { THUMBNAIL_UNCHANGED } from '../../shared/downloads'
import {
  app,
  BaseWindow,
  WebContentsView,
  type BaseWindowConstructorOptions,
  type WebContents,
  type WebPreferences
} from 'electron'
import { join } from 'node:path'
import type { AccountState } from '@shared/account'
import type { BrowserEvent } from '@shared/browser'
import type { DetectionMode } from '@shared/detection'
import type { DownloadItemView } from '@shared/downloads'
import type { ScheduleState } from '@shared/schedule'
import { IpcChannels } from '@shared/ipc-channels'
import type { SecurityReport } from '@shared/types'
import { AppMenuOverlay } from './AppMenuOverlay'
import { DetectionPopout } from './DetectionPopout'
import { LayoutController } from './LayoutController'
import { createUiTrustPolicy, type UiTrustPolicy } from './UiTrustPolicy'

/** Set to false to fall back to the standard Windows title bar. */
const CUSTOM_TITLE_BAR = true
const TITLE_BAR_HEIGHT = 40
const BACKGROUND = '#0C0B1A'
/** Incognito windows use the darker "night" palette; this matches --color-velo-bg there. */
const INCOGNITO_BACKGROUND = '#08070B'
const LIGHT_BACKGROUND = '#ECEBF5'
const SHOW_FALLBACK_MS = 5000
const MAX_RECOVERIES = 3

/**
 * Single source of truth for the trusted UI view's web preferences. The same object builds
 * the view and feeds the diagnostics report, so the two cannot drift apart.
 */
const UI_WEB_PREFERENCES: WebPreferences = {
  preload: join(__dirname, '../preload/index.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
  spellcheck: false,
  devTools: !app.isPackaged
}

/** Log-safe description of a URL: origin only, never paths or queries. */
function describeUrl(raw: string): string {
  try {
    const url = new URL(raw)
    return url.protocol === 'file:' ? 'file:' : url.origin
  } catch {
    return 'invalid-url'
  }
}

/**
 * The application window: a BaseWindow that hosts ONE trusted UI view.
 * Website views (one per tab) are added in Phase 3 and are owned by TabManager.
 * Untrusted content must never be shown inside the UI view.
 */
export interface AppWindowOptions {
  /** An incognito window: private session, no history, the incognito theme. */
  incognito?: boolean
}

export class AppWindow {
  readonly layout = new LayoutController()
  readonly incognito: boolean
  /** The three-dots VELO menu, drawn in its own view above the website views. */
  readonly appMenu: AppMenuOverlay

  private readonly win: BaseWindow
  private readonly uiView: WebContentsView
  private readonly trust: UiTrustPolicy
  private readonly onClosed: () => void
  private readonly canClose: () => boolean
  private readonly resizeListeners = new Set<() => void>()
  private readonly closedListeners = new Set<() => void>()
  private readonly focusListeners = new Set<() => void>()
  /** The detection list in its own smaller window, while one is open. */
  private popout: DetectionPopout | null = null
  /** The page this window's UI loads (the incognito UI has ?mode=incognito). */
  private readonly entryUrl: string
  private showTimer: NodeJS.Timeout | null = null
  private recoveries = 0
  private disposed = false
  private readonly sentThumbnails = new Map<string, string>()

  constructor(onClosed: () => void, canClose: () => boolean = () => true, options: AppWindowOptions = {}) {
    this.onClosed = onClosed
    this.canClose = canClose
    this.incognito = options.incognito === true
    const background = this.incognito ? INCOGNITO_BACKGROUND : BACKGROUND

    const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
    this.trust = createUiTrustPolicy({
      devServerUrl,
      rendererDir: join(__dirname, '../renderer')
    })
    const entry = new URL(this.trust.entryUrl)
    if (this.incognito) entry.searchParams.set('mode', 'incognito')
    this.entryUrl = entry.href

    const frameOptions: BaseWindowConstructorOptions = CUSTOM_TITLE_BAR
      ? {
          titleBarStyle: 'hidden',
          titleBarOverlay: {
            color: background,
            symbolColor: this.incognito ? '#9C93AA' : '#A1A1B5',
            height: TITLE_BAR_HEIGHT
          }
        }
      : {}

    this.win = new BaseWindow({
      title: this.incognito ? 'VELO Incognito' : 'VELO',
      width: 1360,
      height: 860,
      minWidth: 960,
      minHeight: 600,
      show: false,
      backgroundColor: background,
      ...frameOptions
    })

    this.uiView = new WebContentsView({ webPreferences: UI_WEB_PREFERENCES })

    this.uiView.setBackgroundColor(background)
    this.win.contentView.addChildView(this.uiView)
    this.fitUiView()

    this.appMenu = new AppMenuOverlay(this.win, this.trust, this.entryUrl, UI_WEB_PREFERENCES, (open) => {
      const ui = this.uiView.webContents
      if (!this.disposed && !ui.isDestroyed()) ui.send(IpcChannels.appMenuState, open)
    })

    this.hardenUiContents()
    this.wireWindowEvents()
  }

  /**
   * Matches the window frame and caption buttons to VELO's theme. Incognito always stays dark.
   */
  applyTheme(dark: boolean): void {
    if (this.disposed || this.incognito) return
    const background = dark ? BACKGROUND : LIGHT_BACKGROUND
    try {
      this.win.setBackgroundColor(background)
      if (!this.uiView.webContents.isDestroyed()) this.uiView.setBackgroundColor(background)
      if (CUSTOM_TITLE_BAR) {
        this.win.setTitleBarOverlay({ color: background, symbolColor: dark ? '#A1A1B5' : '#4A4766', height: TITLE_BAR_HEIGHT })
      }
    } catch {
      // The window is closing.
    }
  }

  /** Loads the UI and shows the window once it has painted. */
  open(): void {
    const contents = this.uiView.webContents
    contents.once('did-finish-load', () => this.showWindow())
    this.showTimer = setTimeout(() => this.showWindow(), SHOW_FALLBACK_MS)

    contents.loadURL(this.entryUrl).catch((error: unknown) => {
      console.error('[VELO] Failed to load UI:', error)
      this.showWindow()
    })
    this.appMenu.load()
  }

  focus(): void {
    if (this.disposed || this.win.isDestroyed()) return
    if (this.win.isMinimized()) this.win.restore()
    this.win.focus()
  }

  /** Opens the detection list in a separate window (or brings the open one forward). */
  openDetectionPopout(mode: DetectionMode): void {
    if (this.disposed || this.win.isDestroyed()) return

    if (this.popout === null) {
      this.popout = new DetectionPopout({
        parent: this.win,
        trust: this.trust,
        entryUrl: this.entryUrl,
        webPreferences: UI_WEB_PREFERENCES,
        background: this.incognito ? INCOGNITO_BACKGROUND : BACKGROUND,
        symbolColor: this.incognito ? '#9C93AA' : '#A1A1B5',
        title: this.incognito ? 'VELO Incognito - Detection' : 'VELO - Detection',
        onClosed: () => {
          this.popout = null
        }
      })
    }

    this.popout.show(mode)
  }

  /** True only for the detection window's own view, while it shows a trusted VELO page. */
  isDetectionPopoutSender(sender: WebContents): boolean {
    return this.popout?.isSender(sender) ?? false
  }

  /**
   * True only for the trusted UI view's WebContents, and only while it is
   * actually showing a trusted VELO page.
   */
  isUiSender(sender: WebContents): boolean {
    if (this.disposed || this.uiView.webContents.isDestroyed()) return false
    return sender.id === this.uiView.webContents.id &&
      this.trust.isTrustedUrl(sender.getURL())
  }

  getSecurityReport(): SecurityReport {
    return {
      contextIsolation: UI_WEB_PREFERENCES.contextIsolation === true,
      nodeIntegration: UI_WEB_PREFERENCES.nodeIntegration === true,
      sandbox: UI_WEB_PREFERENCES.sandbox === true,
      webSecurity: UI_WEB_PREFERENCES.webSecurity !== false
    }
  }

  // ---- What the browser engine (TabManager) needs from the window ----------------------

  addView(view: WebContentsView): void {
    if (this.disposed || this.win.isDestroyed()) return
    // A new website view would land on top of the open menu, so the menu closes first.
    this.appMenu.close()
    this.win.contentView.addChildView(view)
  }

  removeView(view: WebContentsView): void {
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view)
  }

  getContentSize(): { width: number; height: number } {
    if (this.win.isDestroyed()) return { width: 0, height: 0 }
    const { width, height } = this.win.getContentBounds()
    return { width, height }
  }

  setFullScreen(flag: boolean): void {
    if (!this.win.isDestroyed()) this.win.setFullScreen(flag)
  }

  sendToUi(event: BrowserEvent): void {
    const contents = this.uiView.webContents
    if (!this.disposed && !contents.isDestroyed()) contents.send(IpcChannels.browserEvent, event)

    // The detection window follows this window's tabs and media; the rest is for the main UI only.
    if (event.type === 'state' || event.type === 'media-state') {
      this.popout?.send(IpcChannels.browserEvent, event)
    }
  }

  sendAccountState(state: AccountState): void {
    const contents = this.uiView.webContents
    if (!this.disposed && !contents.isDestroyed()) contents.send(IpcChannels.accountChanged, state)
  }

  sendDownloadItems(items: DownloadItemView[]): void {
    const contents = this.uiView.webContents
    if (!this.disposed && !contents.isDestroyed()) {
      const ids = new Set<string>()
      const slim = items.map((item) => {
        ids.add(item.id)
        const thumb = item.thumbnailUrl
        if (thumb === null || thumb === '') return item
        if (this.sentThumbnails.get(item.id) === thumb) return { ...item, thumbnailUrl: THUMBNAIL_UNCHANGED }
        this.sentThumbnails.set(item.id, thumb)
        return item
      })
      for (const id of this.sentThumbnails.keys()) if (!ids.has(id)) this.sentThumbnails.delete(id)
      contents.send(IpcChannels.downloadsChanged, slim)
    }
  }

  sendScheduleState(state: ScheduleState): void {
    const contents = this.uiView.webContents
    if (!this.disposed && !contents.isDestroyed()) contents.send(IpcChannels.scheduleChanged, state)
  }

  focusUi(): void {
    const contents = this.uiView.webContents
    if (!this.disposed && !contents.isDestroyed()) contents.focus()
  }

  onContentResized(listener: () => void): void {
    this.resizeListeners.add(listener)
  }

  /** Runs once, after the window has closed and released its UI view. */
  onWindowClosed(listener: () => void): void {
    this.closedListeners.add(listener)
  }

  onWindowFocused(listener: () => void): void {
    this.focusListeners.add(listener)
  }

  /** Closes this window (the normal close checks still apply). */
  close(): void {
    if (!this.disposed && !this.win.isDestroyed()) this.win.close()
  }

  /**
   * Releases every child view. Child WebContents are NOT closed automatically
   * when a BaseWindow goes away, so they are closed explicitly here.
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.resizeListeners.clear()
    this.appMenu.dispose()
    this.popout?.dispose()
    this.popout = null

    if (this.showTimer) {
      clearTimeout(this.showTimer)
      this.showTimer = null
    }

    try {
      if (!this.win.isDestroyed()) {
        this.win.contentView.removeChildView(this.uiView)
      }
    } catch {
      // The window is already gone; nothing left to detach.
    }

    if (!this.uiView.webContents.isDestroyed()) {
      this.uiView.webContents.close()
    }
  }

  private showWindow(): void {
    if (this.disposed || this.win.isDestroyed() || this.win.isVisible()) return
    this.win.show()
    // Opening VELO puts the keyboard in the address bar, ready to type.
    this.focusUi()
    this.sendToUi({ type: 'command', command: 'focus-address' })
  }

  private fitUiView(): void {
    if (this.win.isDestroyed()) return

    const { width, height } = this.win.getContentBounds()
    this.uiView.setBounds({ x: 0, y: 0, width, height })
  }

  private wireWindowEvents(): void {
    const refit = (): void => {
      this.fitUiView()
      for (const listener of this.resizeListeners) listener()
    }

    this.win.on('resize', refit)
    this.win.on('maximize', refit)
    this.win.on('unmaximize', refit)
    this.win.on('restore', refit)
    this.win.on('enter-full-screen', refit)
    this.win.on('leave-full-screen', refit)

    this.win.on('close', (event) => {
      if (this.disposed || this.canClose()) return

      event.preventDefault()
      this.onClosed()
    })

    this.win.on('focus', () => {
      for (const listener of this.focusListeners) listener()
    })

    this.win.on('closed', () => {
      this.dispose()
      const listeners = [...this.closedListeners]
      this.closedListeners.clear()
      for (const listener of listeners) listener()
    })
  }

  /**
   * The UI view may only ever show VELO's own pages.
   * Untrusted navigation is blocked before it commits.
   */
  private hardenUiContents(): void {
    const contents = this.uiView.webContents

    const veto = (details: {
      url: string
      preventDefault: () => void
    }): void => {
      if (this.trust.isTrustedUrl(details.url)) return

      details.preventDefault()
      console.warn(
        '[VELO] Blocked UI navigation to',
        describeUrl(details.url)
      )
    }

    contents.on('will-navigate', veto)
    contents.on('will-frame-navigate', veto)
    contents.on('will-redirect', veto)

    contents.setWindowOpenHandler(() => ({ action: 'deny' }))

    contents.on('did-navigate', (_event, url) => {
      this.enforceCommittedUrl(url)
    })

    contents.on('did-frame-navigate', (_event, url) => {
      this.enforceCommittedUrl(url)
    })

    if (!app.isPackaged) {
      contents.on('before-input-event', (event, input) => {
        if (
          input.type === 'keyDown' &&
          input.control &&
          input.shift &&
          input.key.toLowerCase() === 'i'
        ) {
          contents.toggleDevTools()
          event.preventDefault()
        }
      })
    }
  }

  /** Safety net: runs after a navigation committed in the UI view or any of its frames. */
  private enforceCommittedUrl(url: string): void {
    const contents = this.uiView.webContents

    if (this.disposed || contents.isDestroyed()) return

    if (this.trust.isTrustedUrl(url)) {
      this.recoveries = 0
      return
    }

    console.warn(
      '[VELO] Untrusted content committed in the UI view:',
      describeUrl(url)
    )

    contents.stop()

    if (this.recoveries >= MAX_RECOVERIES) return

    this.recoveries += 1
    contents.loadURL(this.entryUrl).catch(() => undefined)
  }
}