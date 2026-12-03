import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'
import { CloseIcon, FilmIcon, ShieldIcon } from './ui/Icons'
import { IconButton, PhaseBadge } from './ui/primitives'

const SOURCES = [
  { name: 'Page video and audio', detail: 'HTML5 media elements on the page' },
  { name: 'Network requests', detail: 'Direct media files seen while the page loads' },
  { name: 'Streaming manifests', detail: 'HLS (.m3u8) and MPEG-DASH (.mpd) playlists' },
  { name: 'Site extraction', detail: 'yt-dlp for supported websites' }
] as const

/**
 * Detection drawer. It sits beside the page slot (the page view shrinks when it opens), so
 * it never needs to draw over a website view. It lists only what detection really finds;
 * until Phase 4 it shows an honest empty state.
 */
export function DetectionDrawer() {
  const open = useUiStore((state) => state.detectionOpen)
  const close = useUiStore((state) => state.closeDetection)
  const tabTitle = useTabsStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.title ?? 'New Tab')

  return (
    <aside
      aria-label="Media detection"
      aria-hidden={!open}
      inert={!open}
      style={{ width: open ? 360 : 0 }}
      className={`shrink-0 overflow-hidden bg-velo-surface transition-[width] duration-200 ease-out ${
        open ? 'border-l border-velo-border' : ''
      }`}
    >
      <div className="flex h-full w-[360px] flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-velo-border px-4">
          <h2 className="text-sm font-semibold text-velo-text">Media detection</h2>
          <IconButton label="Close detection panel" onClick={close}>
            <CloseIcon size={16} />
          </IconButton>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          <p className="text-xs text-velo-muted">
            Current tab: <span className="text-velo-text">{tabTitle}</span>
          </p>

          <div className="rounded-xl border border-velo-border bg-velo-card px-5 py-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-velo-border bg-velo-surface text-velo-muted">
              <FilmIcon size={22} />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-velo-text">No media detected</h3>
            <p className="mt-2 text-xs leading-relaxed text-velo-muted">
              Detection arrives in Phase 4. When a page contains downloadable media, it will be listed here with its real
              formats and sizes. VELO never invents qualities or file sizes.
            </p>
          </div>

          <div>
            <h3 className="mb-2 text-[11px] font-medium tracking-wider text-velo-muted uppercase">Detection sources</h3>
            <ul className="space-y-2">
              {SOURCES.map((source) => (
                <li
                  key={source.name}
                  className="flex items-center justify-between gap-3 rounded-lg border border-velo-border bg-velo-card px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] text-velo-text">{source.name}</p>
                    <p className="truncate text-[11px] text-velo-muted">{source.detail}</p>
                  </div>
                  <PhaseBadge phase={4} />
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="flex shrink-0 items-start gap-2.5 border-t border-velo-border p-4 text-[11px] leading-relaxed text-velo-muted">
          <ShieldIcon size={16} className="mt-0.5 shrink-0" />
          <p>Protected (DRM) streams are identified and refused. VELO never bypasses DRM, paywalls or logins.</p>
        </div>
      </div>
    </aside>
  )
}