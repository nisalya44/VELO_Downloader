import type { ExtractorPlaylistEntry } from '@shared/extractor'
import { formatMediaDuration } from '../lib/mediaPresentation'

interface PlaylistPickerProps {
  entries: readonly ExtractorPlaylistEntry[]
  /** The ticked track IDs. */
  selected: readonly string[]
  onChange: (selected: string[]) => void
  disabled?: boolean
  noun: 'tracks' | 'videos'
}

/**
 * The tracks of a playlist or Mix. Everything starts ticked, so one click downloads the whole list;
 * unticking leaves out what is not wanted, and a single tick downloads just that one.
 */
export function PlaylistPicker({ entries, selected, onChange, disabled = false, noun }: PlaylistPickerProps) {
  const chosen = new Set(selected)
  const buttonClass =
    'app-no-drag rounded border border-velo-border px-2 py-0.5 text-[10px] text-velo-text transition-colors hover:border-velo-accent/50 disabled:opacity-50'
  return (
    <fieldset disabled={disabled} className="mt-3 space-y-1.5">
      <legend className="sr-only">Choose {noun}</legend>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] tracking-wider text-velo-muted uppercase">
          {selected.length} of {entries.length} {noun} selected
        </p>
        <div className="flex gap-1.5">
          <button type="button" className={buttonClass} onClick={() => onChange(entries.map((entry) => entry.id))}>
            All
          </button>
          <button type="button" className={buttonClass} onClick={() => onChange([])}>
            None
          </button>
        </div>
      </div>
      <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-velo-border px-3 py-2">
        {entries.map((entry, index) => (
          <label key={entry.id} className="app-no-drag flex items-center gap-2 text-xs text-velo-text">
            <input
              type="checkbox"
              checked={chosen.has(entry.id)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? entries.filter((item) => chosen.has(item.id) || item.id === entry.id).map((item) => item.id)
                    : selected.filter((id) => id !== entry.id)
                )
              }
            />
            <span className="w-5 shrink-0 text-right text-velo-muted">{index + 1}</span>
            <span className="min-w-0 flex-1 truncate" title={entry.title}>
              {entry.title}
            </span>
            {entry.durationSeconds !== null ? (
              <span className="shrink-0 text-velo-muted">{formatMediaDuration(entry.durationSeconds)}</span>
            ) : null}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
