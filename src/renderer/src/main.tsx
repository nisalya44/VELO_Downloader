import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import App from './App'
import { AppMenuPanel } from './components/appMenu/AppMenuPanel'
import { isIncognitoWindow } from './lib/windowMode'

const container = document.getElementById('root')
if (!container) throw new Error('Root element #root not found')

// The same page is loaded twice: once as VELO itself, and once (with #velo-menu) as the
// transparent view that shows the three-dots menu above website pages.
const isMenuView = window.location.hash === '#velo-menu'
if (isMenuView) document.documentElement.classList.add('velo-menu-view')
// Incognito windows (and their menu) use the night theme defined in index.css.
if (isIncognitoWindow) document.documentElement.classList.add('velo-incognito')

createRoot(container).render(
  <StrictMode>
    {isMenuView ? <AppMenuPanel /> : <App />}
  </StrictMode>
)
