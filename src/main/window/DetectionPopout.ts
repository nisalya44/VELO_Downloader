import {
  BaseWindow,
  WebContentsView,
  screen,
  type WebContents,
  type WebPreferences
} from 'electron'
import { detectionPopoutHash, type DetectionMode } from '@shared/detection'
import { computePopoutBounds, POPOUT_MIN_HEIGHT, POPOUT_MIN_WIDTH } from './detectionPopoutBounds'
import type { UiTrustPolicy } from './UiTrustPolicy'
import { veloIcon } from '../branding'

const TITLE_BAR_HEIGHT = 40
const SHOW_FALLBACK_MS = 3000

export interface DetectionPopoutOptions {
  /** The VELO window this one belongs to. It stays above it and closes with it. */
  parent: BaseWindow
  trust: UiTrustPolicy
  /** The page VELO's UI loads (an incognito window's address already carries its theme). */
  entryUrl: string
  webPreferences: WebPreferences
  background: string
  symbolColor: string
  title: string
  /** Runs once, after the user (or the parent window) has closed this window. */
  onClosed: () => void
}

/**
 * The detection list in its own, smaller window. It shows the same trusted VELO page as the main
 * window (with a hash that selects the detection layout), so it is held to the same rules: it may
 * only ever show VELO's own page, and it is released when the window closes.
 */
export class DetectionPopout {
  private readonly win: BaseWindow
  private readonly view: WebContentsView
  private showTimer: NodeJS.Timeout | null = null
  private disposed = false
  private loadedMode: DetectionMode | null = null

  constructor(private readonly options: DetectionPopoutOptions) {
    const parentBounds = options.parent.getBounds()
    const workArea = screen.getDisplayMatching(parentBounds).workArea

    this.win = new BaseWindow({
      parent: options.parent,
      title: options.title,
      icon: veloIcon(),
      ...computePopoutBounds(parentBounds, workArea),
      minWidth: POPOUT_MIN_WIDTH,
      minHeight: POPOUT_MIN_HEIGHT,
      show: false,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: options.background,
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: options.background,
        symbolColor: options.symbolColor,
        height: TITLE_BAR_HEIGHT
      }
    })

    this.view = new WebContentsView({ webPreferences: options.webPreferences })
    this.view.setBackgroundColor(options.background)
    this.win.contentView.addChildView(this.view)
    this.fitView()

    this.harden()
    this.wireWindowEvents()
  }

  /** Shows the window with the given list, loading the page first if it is not loaded yet. */
  show(mode: DetectionMode): void {
    if (this.disposed || this.win.isDestroyed()) return
    const contents = this.view.webContents

    // The first time, the window appears once its page has painted, so it never flashes blank.
    const firstLoad = this.loadedMode === null
    if (firstLoad) {
      contents.once('did-finish-load', () => this.reveal())
      this.showTimer = setTimeout(() => this.reveal(), SHOW_FALLBACK_MS)
    }

    if (this.loadedMode !== mode) {
      // Only the hash changes when the window is already open, so the page switches lists in place.
      const url = new URL(this.options.entryUrl)
      url.hash = detectionPopoutHash(mode)
      this.loadedMode = mode
      contents.loadURL(url.href).catch((error: unknown) => {
        console.error('[VELO] Failed to load the detection window:', error)
        this.reveal()
      })
    }

    if (!firstLoad) this.reveal()
  }

  /** True only for this window's own view, while it shows a trusted VELO page. */
  isSender(sender: WebContents): boolean {
    const contents = this.view.webContents
    if (this.disposed || contents.isDestroyed()) return false
    return sender.id === contents.id && this.options.trust.isTrustedUrl(sender.getURL())
  }

  /** Sends a message to this window's page. */
  send(channel: string, payload: unknown): void {
    const contents = this.view.webContents
    if (!this.disposed && !contents.isDestroyed()) contents.send(channel, payload)
  }

  /** Releases the view. Child WebContents are not closed with their window, so this does it. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true

    if (this.showTimer) {
      clearTimeout(this.showTimer)
      this.showTimer = null
    }

    try {
      if (!this.win.isDestroyed()) this.win.contentView.removeChildView(this.view)
    } catch {
      // The window is already gone; nothing left to detach.
    }

    if (!this.view.webContents.isDestroyed()) this.view.webContents.close()

    if (!this.win.isDestroyed()) this.win.close()
  }

  private reveal(): void {
    if (this.disposed || this.win.isDestroyed()) return
    if (this.showTimer) {
      clearTimeout(this.showTimer)
      this.showTimer = null
    }
    if (this.win.isMinimized()) this.win.restore()
    if (!this.win.isVisible()) this.win.show()
    this.win.focus()
  }

  private fitView(): void {
    if (this.win.isDestroyed()) return
    const { width, height } = this.win.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }

  private wireWindowEvents(): void {
    this.win.on('resize', () => this.fitView())

    this.win.on('closed', () => {
      this.dispose()
      this.options.onClosed()
    })
  }

  /** This view may only ever show VELO's own page, the same rule as the main window's UI view. */
  private harden(): void {
    const contents = this.view.webContents
    const veto = (details: { url: string; preventDefault: () => void }): void => {
      if (!this.options.trust.isTrustedUrl(details.url)) details.preventDefault()
    }
    contents.on('will-navigate', veto)
    contents.on('will-frame-navigate', veto)
    contents.on('will-redirect', veto)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  }
}
