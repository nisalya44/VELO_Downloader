import { app, Menu, session } from 'electron'
import { createBrowserSession } from './browser/browserSession'
import { TabManager } from './browser/TabManager'
import { registerBrowserHandlers } from './ipc/registerBrowserHandlers'
import { registerIpcHandlers } from './ipc/registerHandlers'
import { ShutdownCoordinator } from './services/ShutdownCoordinator'
import { AppWindow } from './window/AppWindow'

let appWindow: AppWindow | null = null
let tabManager: TabManager | null = null
let quitReady = false

/** Cleanup that must finish before VELO exits. Phase 5 adds the download-journal flush here. */
const shutdown = new ShutdownCoordinator()

function lockDownDefaultSession(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
}

app.on('web-contents-created', (_event, contents) => {
  // Never allow <webview>; deny popups by default (TabManager overrides this per website view).
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
})

function bootstrap(): void {
  app.setAppUserModelId('com.velo.app')
  Menu.setApplicationMenu(null)
  lockDownDefaultSession()

  appWindow = new AppWindow(() => app.quit())

  const browserSession = createBrowserSession({
    onDownloadIntercepted: (info, webContentsId) => tabManager?.handleInterceptedDownload(info, webContentsId)
  })
  tabManager = new TabManager({ host: appWindow, layout: appWindow.layout, session: browserSession })
  shutdown.register('browser-tabs', () => tabManager?.disposeAll())

  registerIpcHandlers(appWindow)
  registerBrowserHandlers(appWindow, tabManager)
  appWindow.open()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => appWindow?.focus())
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', (event) => {
    if (quitReady) {
      appWindow?.dispose()
      appWindow = null
      return
    }
    // Pause the quit, run cleanup (website views now, download checkpoints in Phase 5), then quit for real.
    event.preventDefault()
    void shutdown.run().then((report) => {
      if (report.failed.length > 0 || report.timedOut.length > 0) {
        console.warn('[VELO] Shutdown tasks had problems:', JSON.stringify(report))
      }
      quitReady = true
      app.quit()
    })
  })
  void app.whenReady().then(bootstrap)
}