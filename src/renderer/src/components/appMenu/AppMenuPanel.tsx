import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AppMenuAnchor, AppMenuCommand } from '@shared/appMenu'
import { DownloadIcon, TrashIcon } from '../ui/Icons'

const PANEL_WIDTH = 300
const EDGE = 8

function MenuIcon({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

const NewTabIcon = () => (
  <MenuIcon size={22}>
    <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
    <path d="M12 5h6a2.5 2.5 0 0 1 2.5 2.5V10H12z" fill="currentColor" />
  </MenuIcon>
)

const NewWindowIcon = () => (
  <MenuIcon size={22}>
    <path d="M14 5H6a2.5 2.5 0 0 0-2.5 2.5v9A2.5 2.5 0 0 0 6 19h12a2.5 2.5 0 0 0 2.5-2.5V12" />
    <path d="M19 3v6M16 6h6" />
  </MenuIcon>
)

const IncognitoIcon = () => (
  <MenuIcon size={22}>
    <path d="M3 11.5h18" />
    <path d="M6 11.5 7.6 5.6a1 1 0 0 1 1.3-.7L12 6l3.1-1.1a1 1 0 0 1 1.3.7L18 11.5" />
    <circle cx="7.5" cy="16.5" r="2.5" />
    <circle cx="16.5" cy="16.5" r="2.5" />
    <path d="M10 16.2a2.6 2.6 0 0 1 4 0" />
  </MenuIcon>
)

const HistoryIcon = () => (
  <MenuIcon>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
    <path d="M3.5 4.5V8H7" />
    <path d="M12 8v4.5l3 1.8" />
  </MenuIcon>
)

const SettingsIcon = () => (
  <MenuIcon>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </MenuIcon>
)

const ExitIcon = () => (
  <MenuIcon>
    <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
    <path d="M10 8l-4 4 4 4M6 12h10" />
  </MenuIcon>
)

const GuideIcon = () => (
  <MenuIcon>
    <path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14l-4-3H6a2 2 0 0 1-2-2z" />
    <path d="M8 8h8M8 12h5" />
  </MenuIcon>
)

const TILES: { command: AppMenuCommand; label: string; icon: ReactNode; shortcut: string }[] = [
  { command: 'new-tab', label: 'New tab', icon: <NewTabIcon />, shortcut: 'Ctrl+T' },
  { command: 'new-window', label: 'New window', icon: <NewWindowIcon />, shortcut: 'Ctrl+N' },
  { command: 'new-incognito', label: 'Incognito', icon: <IncognitoIcon />, shortcut: 'Ctrl+Shift+N' }
]

const ROWS: { command: AppMenuCommand; label: string; shortcut: string; icon: ReactNode }[] = [
  { command: 'history', label: 'History', shortcut: 'Ctrl+H', icon: <HistoryIcon /> },
  { command: 'downloads', label: 'Downloads', shortcut: 'Ctrl+J', icon: <DownloadIcon /> },
  { command: 'delete-browsing-data', label: 'Delete browsing data', shortcut: 'Ctrl+Shift+Del', icon: <TrashIcon /> },
  { command: 'feature-guide', label: 'Welcome & feature guide', shortcut: '', icon: <GuideIcon /> }
]

/**
 * The VELO menu panel. This renders inside the transparent menu view (AppMenuOverlay), which covers
 * the whole window while open: the panel sits under the three-dots button and a click anywhere
 * else closes the menu.
 */
export function AppMenuPanel() {
  const [anchor, setAnchor] = useState<AppMenuAnchor | null>(null)
  const [openCount, setOpenCount] = useState(0)
  const firstRef = useRef<HTMLButtonElement>(null)

  useEffect(
    () =>
      window.velo.appMenu.onOpen((next) => {
        setAnchor(next)
        setOpenCount((count) => count + 1)
      }),
    []
  )

  // Each time the menu opens, the keyboard starts on the first entry.
  useEffect(() => {
    if (openCount > 0) firstRef.current?.focus({ preventScroll: true })
  }, [openCount])

  if (anchor === null) return null

  const run = (command: AppMenuCommand): void => window.velo.appMenu.run(command)

  const right = Math.max(EDGE, window.innerWidth - (anchor.x + anchor.width))
  const top = anchor.y + anchor.height + 6

  return (
    <div className="fixed inset-0" onMouseDown={() => window.velo.appMenu.close()}>
      <div
        key={openCount}
        role="menu"
        aria-label="VELO menu"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') window.velo.appMenu.close()
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
          const index = items.indexOf(document.activeElement as HTMLButtonElement)
          const step = event.key === 'ArrowDown' ? 1 : -1
          items[(index + step + items.length) % items.length]?.focus()
        }}
        className="velo-menu-panel absolute overflow-y-auto rounded-2xl border border-velo-border bg-velo-surface p-3 text-velo-text"
        style={{ top, right, width: PANEL_WIDTH, maxHeight: `calc(100vh - ${top + EDGE}px)` }}
      >
        <div className="grid grid-cols-3 gap-2">
          {TILES.map((tile, index) => (
            <button
              key={tile.command}
              ref={index === 0 ? firstRef : undefined}
              type="button"
              role="menuitem"
              title={`${tile.label} (${tile.shortcut})`}
              onClick={() => run(tile.command)}
              className="velo-menu-item flex h-[70px] flex-col items-center justify-center gap-1.5 rounded-xl border border-velo-accent/35 text-velo-accent-hover transition-colors hover:border-velo-accent/70 hover:bg-velo-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velo-accent"
            >
              {tile.icon}
              <span className="text-xs text-velo-text">{tile.label}</span>
            </button>
          ))}
        </div>

        <h2 className="mt-4 mb-2 px-1 text-[15px] font-semibold">Your VELO</h2>
        <div className="overflow-hidden rounded-xl bg-velo-card">
          {ROWS.map((row) => (
            <button
              key={row.command}
              type="button"
              role="menuitem"
              onClick={() => run(row.command)}
              className="velo-menu-item flex h-10 w-full items-center gap-3.5 px-3.5 text-left text-[13px] transition-colors hover:bg-white/[0.06] focus-visible:bg-white/[0.06] focus-visible:outline-none"
            >
              <span className="text-velo-muted">{row.icon}</span>
              <span className="min-w-0 flex-1">{row.label}</span>
              <span className="text-xs text-velo-muted">{row.shortcut}</span>
            </button>
          ))}
        </div>

        <div className="mt-3 flex items-center justify-between">
          <button
            type="button"
            role="menuitem"
            onClick={() => run('settings')}
            className="velo-menu-item flex h-9 items-center gap-2 rounded-lg px-2.5 text-[13px] text-velo-accent-hover transition-colors hover:bg-velo-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velo-accent"
          >
            <SettingsIcon />
            Settings
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => run('exit')}
            className="velo-menu-item flex h-9 items-center gap-2 rounded-lg px-2.5 text-[13px] text-velo-accent-hover transition-colors hover:bg-velo-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velo-accent"
          >
            <ExitIcon />
            Exit
          </button>
        </div>
      </div>
    </div>
  )
}
