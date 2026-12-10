import { useCallback, useEffect, useMemo, useState } from 'react'
import type { HistoryEntry, HistoryType } from '@shared/history'
import { ClockIcon, DownloadIcon, ExternalIcon, GlobeIcon, PulseIcon, SearchIcon, TrashIcon } from '../components/ui/Icons'
import { Card, EmptyState, IconButton, PageHeader } from '../components/ui/primitives'
import { useUiStore } from '../stores/uiStore'

type Filter = HistoryType | 'all'

const FILTERS: ReadonlyArray<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'visit', label: 'Browsing' },
  { id: 'search', label: 'Searches' },
  { id: 'download', label: 'Downloads' },
  { id: 'activity', label: 'Activity' }
]

const ICONS = { visit: GlobeIcon, search: SearchIcon, download: DownloadIcon, activity: PulseIcon }
const PAGE_SIZE = 200
const REFRESH_MS = 3000

const buttonClass =
  'app-no-drag h-9 rounded-lg border border-velo-border bg-velo-card px-4 text-sm text-velo-text transition-colors enabled:hover:border-velo-accent disabled:cursor-not-allowed disabled:opacity-40'

/** Everything done in VELO, newest first, grouped by day. */
export function HistoryPage() {
  const [entries, setEntries] = useState<HistoryEntry[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [confirming, setConfirming] = useState(false)
  const showNotice = useUiStore((state) => state.showNotice)
  const setView = useUiStore((state) => state.setView)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setEntries(await window.velo.history.list())
    } catch {
      showNotice('History could not be loaded.')
    }
  }, [showNotice])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [refresh])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return entries.filter(
      (entry) =>
        (filter === 'all' || entry.type === filter) &&
        (needle === '' || `${entry.title} ${entry.detail}`.toLowerCase().includes(needle))
    )
  }, [entries, filter, query])

  const days = useMemo(() => {
    const groups = new Map<string, HistoryEntry[]>()
    for (const entry of visible.slice(0, limit)) {
      const day = new Date(entry.at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      groups.set(day, [...(groups.get(day) ?? []), entry])
    }
    return [...groups]
  }, [visible, limit])

  const act = async (request: Promise<void>): Promise<void> => {
    try {
      await request
    } catch {
      showNotice('History could not be changed.')
    }
    await refresh()
  }

  const label = FILTERS.find((entry) => entry.id === filter)?.label.toLowerCase()
  const hasAny = entries.some((entry) => filter === 'all' || entry.type === filter)

  return (
    <div>
      <PageHeader
        title="History"
        subtitle="Browsing, searches, downloads and activity, kept on this computer."
        actions={
          <button
            type="button"
            disabled={!hasAny}
            onBlur={() => setConfirming(false)}
            onClick={() => {
              if (!confirming) return setConfirming(true)
              setConfirming(false)
              void act(window.velo.history.clear(filter))
            }}
            className={buttonClass}
          >
            {confirming ? 'Click again to clear' : filter === 'all' ? 'Clear all history' : `Clear ${label}`}
          </button>
        }
      />

      <div className="mx-auto max-w-4xl space-y-5 px-8 py-6">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2.5 rounded-lg border border-velo-border bg-velo-card px-3 text-velo-muted focus-within:border-velo-accent">
            <SearchIcon size={16} className="shrink-0" />
            <input
              type="text"
              value={query}
              spellCheck={false}
              autoComplete="off"
              placeholder="Search history"
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-sm text-velo-text outline-none select-text placeholder:text-velo-muted"
            />
          </label>
          <div role="group" aria-label="Filter history" className="flex flex-wrap gap-1.5">
            {FILTERS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-pressed={filter === entry.id}
                onClick={() => {
                  setFilter(entry.id)
                  setLimit(PAGE_SIZE)
                  setConfirming(false)
                }}
                className={`app-no-drag h-8 rounded-lg border px-3 text-xs transition-colors ${
                  filter === entry.id
                    ? 'border-velo-accent/50 bg-velo-accent/10 text-velo-text'
                    : 'border-velo-border text-velo-muted hover:text-velo-text'
                }`}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>

        {visible.length === 0 ? (
          <Card>
            <EmptyState
              icon={<ClockIcon size={22} />}
              title="Nothing here"
              body={entries.length === 0 ? 'What you do in VELO will appear here.' : 'No history matches the current search and filter.'}
            />
          </Card>
        ) : null}

        {days.map(([day, items]) => (
          <section key={day}>
            <h2 className="mb-2.5 text-[11px] font-medium tracking-wider text-velo-muted uppercase">{day}</h2>
            <Card className="divide-y divide-velo-border">
              {items.map((entry) => {
                const Icon = ICONS[entry.type]
                const url = entry.url
                return (
                  <div key={entry.id} className="flex items-center gap-3 px-4 py-2.5">
                    <Icon size={16} className="shrink-0 text-velo-muted" />
                    <span className="w-16 shrink-0 text-xs text-velo-muted tabular-nums">
                      {new Date(entry.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-velo-text select-text" title={entry.title}>{entry.title}</p>
                      {entry.detail !== '' ? (
                        <p className="truncate text-xs text-velo-muted select-text" title={entry.detail}>{entry.detail}</p>
                      ) : null}
                    </div>
                    {url !== null ? (
                      <IconButton
                        label="Open in a new tab"
                        onClick={() => {
                          window.velo.browser.newTab(url)
                          setView('browser')
                        }}
                      >
                        <ExternalIcon size={16} />
                      </IconButton>
                    ) : null}
                    <IconButton label="Delete from history" onClick={() => void act(window.velo.history.remove(entry.id))}>
                      <TrashIcon size={16} />
                    </IconButton>
                  </div>
                )
              })}
            </Card>
          </section>
        ))}

        {visible.length > limit ? (
          <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)} className={buttonClass}>
            Show more
          </button>
        ) : null}
      </div>
    </div>
  )
}
