import {
  app,
  BaseWindow,
  dialog,
  WebContentsView,
  shell,
  type BaseWindowConstructorOptions,
  type WebContents,
  type WebPreferences
} from 'electron'
import { join } from 'node:path'
import type { BrowserEvent } from '@shared/browser'
import type { DownloadItemView } from '@shared/downloads'
import { IpcChannels } from '@shared/ipc-channels'
import type { SecurityReport } from '@shared/types'
import { LayoutController } from './LayoutController'
import { createUiTrustPolicy, type UiTrustPolicy } from './UiTrustPolicy'
import { getGoogleAuthenticationUrl } from '../browser/googleAuth'

/** Set to false to fall back to the standard Windows title bar. */
const CUSTOM_TITLE_BAR = true
const TITLE_BAR_HEIGHT = 40
const BACKGROUND = '#0A0A0F'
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
export class AppWindow {
  readonly layout = new LayoutController()

  private readonly win: BaseWindow
  private readonly uiView: WebContentsView
  private readonly trust: UiTrustPolicy
  private readonly onClosed: () => void
  private readonly canClose: () => boolean
  private readonly resizeListeners = new Set<() => void>()
  private showTimer: NodeJS.Timeout | null = null
  private recoveries = 0
  private disposed = false

  constructor(onClosed: () => void, canClose: () => boolean = () => true) {
    this.onClosed = onClosed
    this.canClose = canClose

    const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
    this.trust = createUiTrustPolicy({
      devServerUrl,
      rendererDir: join(__dirname, '../renderer')
    })

    const frameOptions: BaseWindowConstructorOptions = CUSTOM_TITLE_BAR
      ? {
          titleBarStyle: 'hidden',
          titleBarOverlay: {
            color: BACKGROUND,
            symbolColor: '#A1A1B5',
            height: TITLE_BAR_HEIGHT
          }
        }
      : {}

    this.win = new BaseWindow({
      title: 'VELO',
      width: 1360,
      height: 860,
      minWidth: 960,
      minHeight: 600,
      show: false,
      backgroundColor: BACKGROUND,
      ...frameOptions
    })

    this.uiView = new WebContentsView({ webPreferences: UI_WEB_PREFERENCES })

    this.uiView.setBackgroundColor(BACKGROUND)
    this.win.contentView.addChildView(this.uiView)
    this.fitUiView()

    this.hardenUiContents()
    this.wireWindowEvents()
  }

  /** Loads the UI and shows the window once it has painted. */
  open(): void {
    const contents = this.uiView.webContents
    contents.once('did-finish-load', () => this.showWindow())
    this.showTimer = setTimeout(() => this.showWindow(), SHOW_FALLBACK_MS)

    contents.loadURL(this.trust.entryUrl).catch((error: unknown) => {
      console.error('[VELO] Failed to load UI:', error)
      this.showWindow()
    })
  }

  focus(): void {
    if (this.disposed || this.win.isDestroyed()) return
    if (this.win.isMinimized()) this.win.restore()
    this.win.focus()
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

  /**
   * Opens Google authentication only after explicit user confirmation.
   * The destination is validated again immediately before external launch.
   */
  async openGoogleAuthentication(rawUrl: string): Promise<boolean> {
    const authUrl = getGoogleAuthenticationUrl(rawUrl)

    if (authUrl === null || this.disposed || this.win.isDestroyed()) {
      return false
    }

    const result = await dialog.showMessageBox(this.win, {
      type: 'warning',
      title: 'Continue Google sign-in?',
      message: 'Google sign-in must be completed in your default browser.',
      detail:
        "VELO will open accounts.google.com outside the embedded browser. " +
        "Signing in there does not sign in to VELO's embedded browser session. " +
        'Verify the destination before entering your credentials.',
      buttons: ['Open default browser', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    })

    if (
      result.response !== 0 ||
      this.disposed ||
      this.win.isDestroyed()
    ) {
      return false
    }

    try {
      await shell.openExternal(authUrl)
      return true
    } catch {
      console.warn(
        '[VELO] Unable to open Google sign-in in the default browser.'
      )
      return false
    }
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
    if (!this.disposed && !this.win.isDestroyed()) this.win.contentView.addChildView(view)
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
  }

  sendDownloadItems(items: DownloadItemView[]): void {
    const contents = this.uiView.webContents
    if (!this.disposed && !contents.isDestroyed()) {
      contents.send(IpcChannels.downloadsChanged, items.map((item) => ({ ...item })))
    }
  }

  focusUi(): void {
    const contents = this.uiView.webContents
    if (!this.disposed && !contents.isDestroyed()) contents.focus()
  }

  onContentResized(listener: () => void): void {
    this.resizeListeners.add(listener)
  }

  /**
   * Releases every child view. Child WebContents are NOT closed automatically
   * when a BaseWindow goes away, so they are closed explicitly here.
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.resizeListeners.clear()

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

    this.win.on('closed', () => {
      this.dispose()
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
    contents.loadURL(this.trust.entryUrl).catch(() => undefined)
  }
}