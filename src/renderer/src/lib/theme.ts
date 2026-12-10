import { isIncognitoWindow } from './windowMode'
import { useAppearanceStore } from '../stores/appearanceStore'

/**
 * Applies the saved theme to this view and tells the main process, which sets the colour
 * scheme websites see and repaints the window frame. Incognito windows always stay dark.
 */
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')

function apply(): void {
  const { theme } = useAppearanceStore.getState()
  const light = !isIncognitoWindow && (theme === 'light' || (theme === 'system' && !systemDark.matches))
  document.documentElement.classList.toggle('velo-light', light)
  document.documentElement.style.colorScheme = light ? 'light' : 'dark'
}

let sent: string | null = null
function sync(): void {
  apply()
  const { theme } = useAppearanceStore.getState()
  if (isIncognitoWindow || theme === sent) return
  sent = theme
  window.velo?.settings?.setTheme(theme)
}

sync()
useAppearanceStore.subscribe(sync)
systemDark.addEventListener('change', apply)
