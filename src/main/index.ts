import { app, Menu, session } from 'electron'
import { AppWindow } from './window/AppWindow'
import { registerIpcHandlers } from './ipc/registerHandlers'

let appWindow: AppWindow | null = null

function lockDownDefaultSession(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
}

app.on('web-contents-created', (_event, contents) => {
  // Never allow <webview>; deny popups by default (TabManager overrides this per tab in Phase 3).
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
})

function bootstrap(): void {
  app.setAppUserModelId('com.velo.app')
  Menu.setApplicationMenu(null)
  lockDownDefaultSession()

  appWindow = new AppWindow(() => app.quit())
  registerIpcHandlers(appWindow)
  appWindow.open()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => appWindow?.focus())
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => {
    appWindow?.dispose()
    appWindow = null
  })
  void app.whenReady().then(bootstrap)
}