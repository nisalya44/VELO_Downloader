import { WebContentsView, type BaseWindow, type WebContents, type WebPreferences } from 'electron'
import type { AppMenuAnchor } from '@shared/appMenu'
import { IpcChannels } from '@shared/ipc-channels'
import type { UiTrustPolicy } from './UiTrustPolicy'

/** The renderer shows the menu instead of the full app when its address ends with this hash. */
export const APP_MENU_HASH = 'velo-menu'

/**
 * The VELO menu (three-dots button). Website views are drawn above the main UI view, so a menu
 * drawn in that view would be hidden behind the page. Instead the menu lives in its own
 * transparent view that is put on top of every other view while it is open, and taken out of
 * the window again when it closes. It covers the whole window so a click anywhere outside the
 * menu panel closes it, just like a browser menu.
 */
export class AppMenuOverlay {
  private readonly view: WebContentsView
  private ready = false
  private pendingAnchor: AppMenuAnchor | null = null
  private open = false
  private disposed = false

  constructor(
    private readonly win: BaseWindow,
    private readonly trust: UiTrustPolicy,
    private readonly entryUrl: string,
    webPreferences: WebPreferences,
    private readonly onStateChange: (open: boolean) => void
  ) {
    this.view = new WebContentsView({ webPreferences })
    this.view.setBackgroundColor('#00000000')
    this.harden()

    const contents = this.view.webContents
    contents.on('did-finish-load', () => {
      this.ready = true
      if (this.pendingAnchor !== null && this.open) {
        contents.send(IpcChannels.appMenuOpen, this.pendingAnchor)
        this.pendingAnchor = null
      }
    })
    // Clicking another app, or the window losing focus, closes the menu.
    contents.on('blur', () => this.close())
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault()
        this.close()
      }
    })

    this.win.on('resize', () => this.close())
    this.win.on('blur', () => this.close())
  }

  /** Loads the menu page once, in the background, so opening it later is instant. */
  load(): void {
    const url = new URL(this.entryUrl)
    url.hash = APP_MENU_HASH
    this.view.webContents.loadURL(url.href).catch((error: unknown) => {
      console.error('[VELO] Failed to load the VELO menu:', error)
    })
  }

  isOpen(): boolean {
    return this.open
  }

  /** True only for the menu view itself, while it shows a trusted VELO page. */
  isMenuSender(sender: WebContents): boolean {
    const contents = this.view.webContents
    if (this.disposed || contents.isDestroyed()) return false
    return sender.id === contents.id && this.trust.isTrustedUrl(sender.getURL())
  }

  toggle(anchor: AppMenuAnchor): void {
    if (this.open) this.close()
    else this.show(anchor)
  }

  show(anchor: AppMenuAnchor): void {
    if (this.disposed || this.win.isDestroyed()) return
    const contents = this.view.webContents

    const { width, height } = this.win.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
    // Adding a view that is already a child moves it to the top, above every website view.
    this.win.contentView.addChildView(this.view)
    this.open = true
    this.onStateChange(true)

    if (this.ready) contents.send(IpcChannels.appMenuOpen, anchor)
    else this.pendingAnchor = anchor
    contents.focus()
  }

  close(): void {
    if (!this.open) return
    this.open = false
    this.pendingAnchor = null
    if (!this.win.isDestroyed()) {
      try {
        this.win.contentView.removeChildView(this.view)
      } catch {
        // Already detached.
      }
    }
    this.onStateChange(false)
  }

  dispose(): void {
    if (this.disposed) return
    this.close()
    this.disposed = true
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close()
  }

  /** The menu view may only ever show VELO's own page, the same rule as the main UI view. */
  private harden(): void {
    const contents = this.view.webContents
    const veto = (details: { url: string; preventDefault: () => void }): void => {
      if (!this.trust.isTrustedUrl(details.url)) details.preventDefault()
    }
    contents.on('will-navigate', veto)
    contents.on('will-frame-navigate', veto)
    contents.on('will-redirect', veto)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  }
}
