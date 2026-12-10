import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTabsStore } from '../stores/tabsStore'
import { useUiStore } from '../stores/uiStore'
import { ClockIcon, CloseIcon, DownloadIcon, FilmIcon, SearchIcon } from './ui/Icons'
import { isIncognitoWindow } from '../lib/windowMode'
import { VeloMark } from './VeloMark'
import { StartWallpaper } from './StartWallpaper'
import { SpeedDial } from './SpeedDial'

/**
 * Website view bounds and the VELO start page shown when a tab has not
 * navigated yet. The main process sizes the active WebContentsView to match.
 */
export function PageSlot() {
  const ref = useRef<HTMLDivElement>(null)
  const browserStatus = useTabsStore((state) => state.status)
  const setView = useUiStore((state) => state.setView)
  const openDetection = useUiStore((state) => state.openDetection)
  const ready = browserStatus === 'ready'

  useEffect(() => {
    const el = ref.current
    if (!el) return

    let frame = 0
    const report = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect()
        window.velo.setPageBounds({
          x: Math.max(0, Math.round(rect.x)),
          y: Math.max(0, Math.round(rect.y)),
          width: Math.max(0, Math.round(rect.width)),
          height: Math.max(0, Math.round(rect.height))
        })
      })
    }

    const observer = new ResizeObserver(report)
    observer.observe(el)
    window.addEventListener('resize', report)
    report()

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      cancelAnimationFrame(frame)
    }
  }, [])

  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  /**
   * Sends the text to the same main-process navigation policy as the address bar, which decides
   * between an address and a web search. A pasted link also opens media detection, since
   * that is usually why someone pastes one here.
   */
  const submitSearch = (): void => {
    const input = query.trim()
    if (input === '') {
      searchRef.current?.focus()
      return
    }
    window.velo.browser.navigate(input)
    setView('browser')
    if (/^https?:\/\/\S+$/i.test(input)) openDetection()
    setQuery('')
  }

  const open = (url: string): void => {
    window.velo.browser.navigate(url)
    setView('browser')
  }

  const tools: { label: string; icon: ReactNode; onClick: () => void }[] = [
    { label: 'Detect media', icon: <FilmIcon size={16} />, onClick: openDetection },
    { label: 'Downloads', icon: <DownloadIcon size={16} />, onClick: () => setView('downloads') },
    { label: 'History', icon: <ClockIcon size={16} />, onClick: () => setView('history') }
  ]

  return (
    <main id="page-slot" ref={ref} aria-label="New tab" className="relative flex min-w-0 flex-1 overflow-hidden">
      <StartWallpaper />

      <div className="relative z-10 flex min-h-0 flex-1 overflow-y-auto">
        <div className="m-auto flex w-full max-w-[720px] flex-col items-center px-8 py-12">
          <div className="flex items-center gap-3 text-white/90">
            <VeloMark size={30} />
            <span className="text-lg font-semibold tracking-[0.32em]">{isIncognitoWindow ? 'INCOGNITO' : 'VELO'}</span>
            <span
              title={ready ? 'Browser ready' : browserStatus === 'unavailable' ? 'Browser unavailable' : 'Connecting'}
              className={`h-2 w-2 rounded-full ${
                ready ? 'bg-velo-success' : browserStatus === 'unavailable' ? 'bg-velo-danger' : 'animate-pulse bg-velo-warning'
              }`}
            />
          </div>

          <div
            onClick={() => searchRef.current?.focus()}
            className="velo-glass app-no-drag group mt-7 flex h-14 w-full max-w-[560px] cursor-text items-center gap-3 rounded-full pr-2 pl-2 shadow-[0_18px_50px_-18px_rgb(0_0_0/0.8)] transition-all focus-within:border-white/25 focus-within:bg-white/[0.12] focus-within:shadow-[0_0_0_4px_rgb(122_92_255/0.25),0_18px_50px_-18px_rgb(0_0_0/0.8)] hover:bg-white/[0.10]"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/35">
              <VeloMark size={20} />
            </span>
            <input
              ref={searchRef}
              type="text"
              value={query}
              disabled={!ready}
              spellCheck={false}
              autoComplete="off"
              aria-label="Search the web or paste a video link"
              placeholder="Search the web or paste a video link"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submitSearch()
                if (event.key === 'Escape') {
                  setQuery('')
                  event.currentTarget.blur()
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-[15px] font-medium text-white outline-none select-text placeholder:text-white/70 disabled:cursor-not-allowed"
            />
            {query ? (
              <button
                type="button"
                title="Clear"
                aria-label="Clear search"
                onClick={(event) => {
                  event.stopPropagation()
                  setQuery('')
                  searchRef.current?.focus()
                }}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
              >
                <CloseIcon size={14} />
              </button>
            ) : null}
            <button
              type="button"
              title="Search"
              aria-label="Search"
              disabled={!ready}
              onClick={(event) => {
                event.stopPropagation()
                submitSearch()
              }}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-velo-accent text-white shadow-[0_0_24px_-4px_var(--color-velo-accent)] transition-transform hover:scale-105 active:scale-95 disabled:opacity-50"
            >
              <SearchIcon size={17} />
            </button>
          </div>

          <SpeedDial ready={ready} onOpen={open} />

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            {tools.map((tool) => (
              <button
                key={tool.label}
                type="button"
                onClick={tool.onClick}
                className="velo-glass velo-glass-hover app-no-drag inline-flex h-9 items-center gap-2 rounded-full px-4 text-xs font-medium text-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velo-accent"
              >
                {tool.icon}
                {tool.label}
              </button>
            ))}
          </div>

          {isIncognitoWindow ? <IncognitoFacts /> : null}
        </div>
      </div>
    </main>
  )
}

/** What incognito does and does not hide, stated plainly so nobody overestimates it. */
function IncognitoFacts() {
  return (
    <div className="velo-incognito-facts mt-10 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-2">
      <section className="velo-glass rounded-2xl p-4">
        <h2 className="text-sm font-medium text-velo-accent-hover">VELO won't keep</h2>
        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-white/65">
          <li>The pages you visit here, in your history</li>
          <li>Cookies, sign-ins and site data, once the last incognito window closes</li>
          <li>Anything typed into forms on these pages</li>
        </ul>
      </section>
      <section className="velo-glass rounded-2xl p-4">
        <h2 className="text-sm font-medium text-white/90">Still visible to</h2>
        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-white/65">
          <li>The websites you visit</li>
          <li>Your network, employer or internet provider</li>
          <li>Your Downloads list and the files you save, which VELO keeps</li>
        </ul>
      </section>
    </div>
  )
}
