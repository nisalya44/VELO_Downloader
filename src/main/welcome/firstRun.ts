import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { veloIcon } from '../branding'

/**
 * The welcome window: a small window (not the full VELO window) that shows what VELO can do.
 * It opens by itself ONLY the first time VELO runs after installation, and can be opened again
 * from the VELO menu ("Welcome & feature guide"). The feature guide PDF can be saved any time.
 */

const SAVE_GUIDE = 'velo-welcome:save-guide'
const CLOSE = 'velo-welcome:close'

let welcome: BrowserWindow | null = null

/** Packaged: <resources>. Development: <project>/resources. */
function resourceDir(): string {
  return app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
}

export function showWelcome(): void {
  if (welcome !== null && !welcome.isDestroyed()) {
    welcome.focus()
    return
  }
  const folder = join(resourceDir(), 'welcome')
  const page = join(folder, 'welcome.html')
  if (!existsSync(page)) return

  const win = new BrowserWindow({
    width: 880,
    height: 740,
    minWidth: 700,
    minHeight: 520,
    title: 'Welcome to VELO',
    icon: veloIcon(),
    backgroundColor: '#0C0B1A',
    show: false,
    center: true,
    autoHideMenuBar: true,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: join(folder, 'welcome-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged
    }
  })
  welcome = win
  win.removeMenu()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    if (welcome === win) welcome = null
  })
  void win.loadFile(page)
}

ipcMain.handle(SAVE_GUIDE, async (event) => {
  const win = welcome
  if (win === null || win.isDestroyed() || event.sender !== win.webContents) return { ok: false }
  const source = join(resourceDir(), 'VELO-Feature-Guide.pdf')
  if (!existsSync(source)) return { ok: false }
  const choice = await dialog.showSaveDialog(win, {
    title: 'Save the VELO feature guide',
    defaultPath: join(app.getPath('downloads'), 'VELO-Feature-Guide.pdf'),
    filters: [{ name: 'PDF document', extensions: ['pdf'] }]
  })
  if (choice.canceled || !choice.filePath) return { ok: false, canceled: true }
  try {
    await copyFile(source, choice.filePath)
    return { ok: true }
  } catch {
    return { ok: false }
  }
})

ipcMain.on(CLOSE, (event) => {
  if (welcome !== null && !welcome.isDestroyed() && event.sender === welcome.webContents) welcome.close()
})

async function showOnFirstRun(): Promise<void> {
  const marker = join(app.getPath('userData'), 'first-run.json')
  if (existsSync(marker)) return
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(marker, JSON.stringify({ welcomeShownAt: new Date().toISOString() }))
  showWelcome()
}

void app.whenReady().then(() => {
  // A moment after startup, so the VELO window is up first.
  setTimeout(() => void showOnFirstRun().catch(() => undefined), 1500)
})
