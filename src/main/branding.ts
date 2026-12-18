import { app, nativeImage, type NativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The VELO logo for windows, the taskbar and any notification VELO shows itself.
 * Packaged: <resources>/icon.ico (Windows) or icon.png. Development: resources/ in the project.
 * Use `new Notification({ title, body, icon: veloIcon() })` for native notifications.
 */
function folder(): string {
  return app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
}

export function veloIconPath(): string {
  const ico = join(folder(), 'icon.ico')
  if (process.platform === 'win32' && existsSync(ico)) return ico
  return join(folder(), 'icon.png')
}

let cached: NativeImage | undefined

export function veloIcon(): NativeImage | undefined {
  if (cached) return cached
  const path = veloIconPath()
  if (!existsSync(path)) return undefined
  const image = nativeImage.createFromPath(path)
  if (image.isEmpty()) return undefined
  cached = image
  return cached
}
