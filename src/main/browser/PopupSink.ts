import { session, type BrowserWindow, type WindowOpenHandlerResponse } from 'electron'

const SINK_PARTITION = 'velo-popup-sink'
const MAX_SINKS = 3
const KEEP_ALIVE_MS = 15_000

/**
 * Pop-up ads often check that window.open() returned a window, and stall the page (the ad
 * overlay will not close, the player will not start) when it returned null. For a blocked
 * pop-up the page is given a real but invisible window instead. That window uses its own
 * empty in-memory session, every request it makes is cancelled, and it is destroyed shortly
 * afterwards. Nothing from the ad site is ever loaded or shown.
 */
export class PopupSink {
  private readonly open = new Set<BrowserWindow>()
  private sessionReady = false

  /** Return value for setWindowOpenHandler when a pop-up must be blocked but the page should not notice. */
  response(): WindowOpenHandlerResponse {
    if (this.open.size >= MAX_SINKS) return { action: 'deny' }
    this.prepareSession()
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        show: false,
        width: 400,
        height: 300,
        skipTaskbar: true,
        focusable: false,
        webPreferences: {
          partition: SINK_PARTITION,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          backgroundThrottling: true,
          autoplayPolicy: 'user-gesture-required'
        }
      }
    }
  }

  /** Call from the opener's 'did-create-window' event. */
  adopt(win: BrowserWindow): void {
    this.open.add(win)
    const contents = win.webContents
    contents.audioMuted = true
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())
    contents.on('will-redirect', (event) => event.preventDefault())

    const timer = setTimeout(() => {
      if (!win.isDestroyed()) win.destroy()
    }, KEEP_ALIVE_MS)
    timer.unref()

    win.once('closed', () => {
      clearTimeout(timer)
      this.open.delete(win)
    })
  }

  /** Destroys every invisible window (used on shutdown). */
  disposeAll(): void {
    for (const win of [...this.open]) {
      if (!win.isDestroyed()) win.destroy()
    }
    this.open.clear()
  }

  private prepareSession(): void {
    if (this.sessionReady) return
    this.sessionReady = true
    const ses = session.fromPartition(SINK_PARTITION)
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    ses.setPermissionCheckHandler(() => false)
    ses.webRequest.onBeforeRequest((_details, callback) => callback({ cancel: true }))
  }
}
