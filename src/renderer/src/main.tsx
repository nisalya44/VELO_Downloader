import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import './lib/theme'
import App from './App'
import { AppMenuPanel } from './components/appMenu/AppMenuPanel'
import { DetectionPopout } from './components/DetectionPopout'
import { isLowSpecPc } from './lib/lowSpec'
import { isIncognitoWindow, readDetectionPopoutMode } from './lib/windowMode'

const container = document.getElementById('root')
if (!container) throw new Error('Root element #root not found')

// The same page is loaded for VELO itself, for the transparent view that shows the three-dots menu
// above website pages (#velo-menu), and for the separate detection window (#velo-detection=...).
const isMenuView = window.location.hash === '#velo-menu'
const detectionPopoutMode = readDetectionPopoutMode()
if (isMenuView) document.documentElement.classList.add('velo-menu-view')
if (isLowSpecPc()) document.documentElement.classList.add('velo-lite')
// Incognito windows (and their menu) use the night theme defined in index.css.
if (isIncognitoWindow) document.documentElement.classList.add('velo-incognito')

createRoot(container).render(
  <StrictMode>
    {isMenuView ? (
      <AppMenuPanel />
    ) : detectionPopoutMode !== null ? (
      <DetectionPopout initialMode={detectionPopoutMode} />
    ) : (
      <App />
    )}
  </StrictMode>
)
