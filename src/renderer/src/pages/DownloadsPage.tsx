import { useMemo } from 'react'
import { countDownloadsByFilter, filterDownloads, type DownloadAction, type DownloadFilter } from '@shared/downloads'
import { DownloadRow } from '../components/DownloadRow'
import { ExtractorPanel } from '../components/ExtractorPanel'
import { DownloadIcon, SearchIcon } from '../components/ui/Icons'
import { Card, EmptyState, PageHeader } from '../components/ui/primitives'
import { useDownloadsStore } from '../stores/downloadsStore'
import { useUiStore } from '../stores/uiStore'

const FILTERS: ReadonlyArray<{ id: DownloadFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'queued', label: 'Queued' },
  { id: 'paused', label: 'Paused' },
  { id: 'completed', label: 'Completed' },
  { id: 'failed', label: 'Failed / Cancelled' }
]

const SUMMARY: ReadonlyArray<{ id: DownloadFilter; label: string }> = [
  { id: 'active', label: 'Active' },
  { id: 'queued', label: 'Queued' },
  { id: 'completed', label: 'Completed' },
  { id: 'failed', label: 'Failed or cancelled' }
]

/**
 * Downloads page. Everything shown comes from the downloads store, which the Phase 5
 * download engine will fill. Until then the store is empty and the page says so.
 */
export function DownloadsPage() {
  const items = useDownloadsStore((state) => state.items)
  const filter = useDownloadsStore((state) => state.filter)
  const query = useDownloadsStore((state) => state.query)
  const setFilter = useDownloadsStore((state) => state.setFilter)
  const setQuery = useDownloadsStore((state) => state.setQuery)
  const showNotice = useUiStore((state) => state.showNotice)

  const counts = useMemo(() => countDownloadsByFilter(items), [items])
  const visible = useMemo(() => filterDownloads(items, filter, query), [items, filter, query])

  const handleAction = async (action: DownloadAction, id: string): Promise<void> => {
    try {
      await window.velo.downloads.performAction(action, id)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'The download action could not be completed.')
    }
  }

  const clearFilters = (): void => {
    setFilter('all')
    setQuery('')
  }

  const renderList = () => {
    if (items.length === 0) {
      return (
        <Card>
          <EmptyState
            icon={<DownloadIcon size={22} />}
            title="No downloads yet"
            body="Paste a video link above, or queue media from the browser. Downloads appear here with live progress, speed, file size and controls."
          />
        </Card>
      )
    }

    if (visible.length === 0) {
      return (
        <Card>
          <EmptyState
            icon={<SearchIcon size={22} />}
            title="No matching downloads"
            body="No download matches the current search and filter."
          >
            <button
              type="button"
              onClick={clearFilters}
              className="app-no-drag h-9 rounded-lg border border-velo-border bg-velo-surface px-4 text-sm text-velo-text transition-colors hover:border-velo-accent"
            >
              Clear search and filter
            </button>
          </EmptyState>
        </Card>
      )
    }

    return (
      <ul className="space-y-3">
        {visible.map((item) => (
          <li key={item.id}>
            <DownloadRow item={item} onAction={handleAction} />
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div>
      <PageHeader title="Downloads" subtitle="Queue, history and progress for every download." />

      <div className="mx-auto max-w-4xl space-y-5 px-8 py-6">
        <Card className="space-y-3 px-4 py-4">
          <div>
            <h2 className="text-sm font-semibold text-velo-text">Download from a link</h2>
            <p className="mt-0.5 text-xs text-velo-muted">
              Works with YouTube and many other video sites. Pick a quality, then VELO downloads and merges it for you.
            </p>
          </div>
          <ExtractorPanel source={{ kind: 'url' }} />
        </Card>

        <div className="grid grid-cols-4 gap-3">
          {SUMMARY.map((tile) => (
            <Card key={tile.id} className="px-4 py-3.5">
              <p className="text-xs text-velo-muted">{tile.label}</p>
              <p className="mt-1 text-2xl font-semibold text-velo-text tabular-nums">{counts[tile.id]}</p>
            </Card>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2.5 rounded-lg border border-velo-border bg-velo-card px-3 text-velo-muted transition-colors focus-within:border-velo-accent focus-within:text-velo-text">
            <SearchIcon size={16} className="shrink-0" />
            <input
              type="text"
              value={query}
              spellCheck={false}
              autoComplete="off"
              placeholder="Search downloads"
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-sm text-velo-text outline-none select-text placeholder:text-velo-muted"
            />
          </label>

          <div role="group" aria-label="Filter downloads" className="flex flex-wrap gap-1.5">
            {FILTERS.map((entry) => {
              const active = filter === entry.id
              return (
                <button
                  key={entry.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(entry.id)}
                  className={`app-no-drag inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors ${
                    active
                      ? 'border-velo-accent/50 bg-velo-accent/10 text-velo-text'
                      : 'border-velo-border text-velo-muted hover:text-velo-text'
                  }`}
                >
                  {entry.label}
                  <span className="text-velo-muted tabular-nums">{counts[entry.id]}</span>
                </button>
              )
            })}
          </div>
        </div>

        {renderList()}
      </div>
    </div>
  )
}