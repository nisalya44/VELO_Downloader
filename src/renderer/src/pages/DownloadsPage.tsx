import { useMemo, useState } from 'react'
import {
  countBulkTargets,
  countDownloadsByFilter,
  filterDownloads,
  type BulkDownloadAction,
  type DownloadAction,
  type DownloadFilter
} from '@shared/downloads'
import { DownloadRow } from '../components/DownloadRow'
import { ExtractorPanel } from '../components/ExtractorPanel'
import { SchedulePanel } from '../components/SchedulePanel'
import { DownloadIcon, PauseIcon, PlayIcon, ReloadIcon, SearchIcon, TrashIcon } from '../components/ui/Icons'
import { Card, EmptyState, PageHeader } from '../components/ui/primitives'
import { describeWhen } from '../lib/scheduleFormat'
import { useDownloadsStore } from '../stores/downloadsStore'
import { useScheduleStore } from '../stores/scheduleStore'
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

const BULK_DONE: Record<BulkDownloadAction, string> = {
  'pause-all': 'paused',
  'resume-all': 'continued',
  'retry-all': 'restarted',
  'delete-unfinished': 'removed from the list',
  'delete-all': 'removed from the list'
}

const bulkButtonClass =
  'app-no-drag inline-flex h-8 items-center gap-1.5 rounded-lg border border-velo-border px-3 text-xs text-velo-text transition-colors enabled:hover:border-velo-accent disabled:cursor-not-allowed disabled:opacity-40'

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
  const schedule = useScheduleStore((state) => state.state)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState<BulkDownloadAction | null>(null)

  // The summary tiles always show the whole list; the filter chips follow the search text.
  const counts = useMemo(() => countDownloadsByFilter(items), [items])
  const chipCounts = useMemo(() => countDownloadsByFilter(items, query), [items, query])
  const targets = useMemo(() => countBulkTargets(items), [items])
  const visible = useMemo(() => filterDownloads(items, filter, query), [items, filter, query])

  const handleAction = async (action: DownloadAction, id: string): Promise<void> => {
    try {
      await window.velo.downloads.performAction(action, id)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'The download action could not be completed.')
    }
  }

  const handleSchedule = async (id: string, startAt: number | null): Promise<void> => {
    try {
      await window.velo.schedule.setStart(id, startAt)
      showNotice(
        startAt === null
          ? 'Start time removed. The download stays paused until you resume it.'
          : `Scheduled to start ${describeWhen(startAt, Date.now())}.`
      )
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'The start time could not be set.')
    }
  }

  const handleBulk = async (action: BulkDownloadAction): Promise<void> => {
    setConfirmingDelete(null)
    setBulkBusy(true)
    try {
      const result = await window.velo.downloads.performBulkAction(action)
      const noun = result.affected === 1 ? 'download' : 'downloads'
      const failedNote = result.failed > 0 ? ` ${result.failed} could not be changed.` : ''
      showNotice(`${result.affected} ${noun} ${BULK_DONE[action]}.${failedNote}`)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'The download action could not be completed.')
    } finally {
      setBulkBusy(false)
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
            <DownloadRow
              item={item}
              onAction={handleAction}
              startAt={schedule?.startAtById[item.id] ?? null}
              pausedBySchedule={schedule?.pausedByWindow.includes(item.id) ?? false}
              waitingForWindow={schedule !== null && !schedule.windowOpen}
              onSchedule={handleSchedule}
            />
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

        <SchedulePanel />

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
            {query.trim() !== '' ? (
              <span role="status" className="shrink-0 text-xs text-velo-muted tabular-nums">
                {visible.length} found
              </span>
            ) : null}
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
                  <span className="text-velo-muted tabular-nums">{chipCounts[entry.id]}</span>
                </button>
              )
            })}
          </div>
        </div>

        {items.length > 0 ? (
          <div role="group" aria-label="Actions for all downloads" className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkBusy || targets['pause-all'] === 0}
              onClick={() => void handleBulk('pause-all')}
              className={bulkButtonClass}
            >
              <PauseIcon size={14} />
              Pause all
              <span className="text-velo-muted tabular-nums">{targets['pause-all']}</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy || targets['resume-all'] === 0}
              onClick={() => void handleBulk('resume-all')}
              className={bulkButtonClass}
            >
              <PlayIcon size={14} />
              Continue all
              <span className="text-velo-muted tabular-nums">{targets['resume-all']}</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy || targets['retry-all'] === 0}
              onClick={() => void handleBulk('retry-all')}
              className={bulkButtonClass}
            >
              <ReloadIcon size={14} />
              Restart all
              <span className="text-velo-muted tabular-nums">{targets['retry-all']}</span>
            </button>

            {confirmingDelete !== null ? (
              <span className="inline-flex items-center gap-2 rounded-lg border border-velo-danger/40 bg-velo-danger/10 py-1 pr-1 pl-3 text-xs text-velo-text">
                {confirmingDelete === 'delete-unfinished'
                  ? `Remove ${targets['delete-unfinished']} unfinished download(s) and their partial files? Completed downloads are kept.`
                  : `Remove all ${targets['delete-all']} downloads from the list? Finished files stay in your folder.`}
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void handleBulk(confirmingDelete)}
                  className="app-no-drag h-6 rounded-md bg-velo-danger px-2.5 text-xs font-medium text-white disabled:opacity-50"
                >
                  Delete
                </button>
                <button type="button" onClick={() => setConfirmingDelete(null)} className="app-no-drag h-6 rounded-md px-2 text-xs text-velo-muted hover:text-velo-text">
                  Cancel
                </button>
              </span>
            ) : (
              <>
                <button
                  type="button"
                  disabled={bulkBusy || targets['delete-unfinished'] === 0}
                  onClick={() => setConfirmingDelete('delete-unfinished')}
                  title="Removes running, waiting, paused, failed and cancelled downloads. Completed downloads are not touched."
                  className={`${bulkButtonClass} enabled:hover:border-velo-danger enabled:hover:text-velo-danger`}
                >
                  <TrashIcon size={14} />
                  Delete unfinished
                  <span className="text-velo-muted tabular-nums">{targets['delete-unfinished']}</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy || targets['delete-all'] === 0}
                  onClick={() => setConfirmingDelete('delete-all')}
                  className={`${bulkButtonClass} enabled:hover:border-velo-danger enabled:hover:text-velo-danger`}
                >
                  <TrashIcon size={14} />
                  Delete all
                  <span className="text-velo-muted tabular-nums">{targets['delete-all']}</span>
                </button>
              </>
            )}
          </div>
        ) : null}

        {renderList()}
      </div>
    </div>
  )
}