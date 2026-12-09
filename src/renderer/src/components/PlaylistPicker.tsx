import type { ExtractorPlaylistEntry } from '@shared/extractor'
import { formatMediaDuration } from '../lib/mediaPresentation'
import { CheckIcon } from './ui/Icons'

interface PlaylistPickerProps {
  entries: readonly ExtractorPlaylistEntry[]
  /** The ticked track IDs. */
  selected: readonly string[]
  onChange: (selected: string[]) => void
  disabled?: boolean
  noun: 'tracks' | 'videos'
}

const BULK_BUTTON =
  'app-no-drag rounded-md border border-velo-border px-2.5 py-1 text-[11px] font-medium text-velo-text transition-colors hover:border-velo-accent/60 hover:bg-velo-accent/10 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-velo-border disabled:hover:bg-transparent'

/**
 * The tracks of a playlist or Mix. Everything starts ticked, so one click downloads the whole list;
 * "Deselect all" clears it, unticking leaves out what is not wanted, and a single tick downloads just that one.
 * Ticked rows are highlighted so the choice can be read at a glance.
 */
export function PlaylistPicker({ entries, selected, onChange, disabled = false, noun }: PlaylistPickerProps) {
  const chosen = new Set(selected)
  const allChosen = entries.length > 0 && entries.every((entry) => chosen.has(entry.id))
  const noneChosen = selected.length === 0
  return (
    // A fieldset will not shrink below its content by default, so a long title stretched it past the panel
    // and pushed the buttons out of view. min-w-0 lets it (and the truncated titles) fit the panel.
    <fieldset disabled={disabled} className="mt-3 min-w-0 space-y-2">
      <legend className="sr-only">Choose {noun}</legend>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <p
          aria-live="polite"
          className={`inline-flex items-center rounded-md border px-2 py-1 text-[11px] font-semibold tracking-wide ${
            noneChosen
              ? 'border-velo-border text-velo-muted'
              : 'border-velo-accent/50 bg-velo-accent/15 text-velo-accent-hover'
          }`}
        >
          {selected.length} of {entries.length} {noun} selected
        </p>
        <div className="flex gap-1.5">
          <button
            type="button"
            className={BULK_BUTTON}
            disabled={allChosen}
            onClick={() => onChange(entries.map((entry) => entry.id))}
          >
            Select all
          </button>
          <button type="button" className={BULK_BUTTON} disabled={noneChosen} onClick={() => onChange([])}>
            Deselect all
          </button>
        </div>
      </div>
      <div className="max-h-56 min-w-0 space-y-0.5 overflow-x-hidden overflow-y-auto rounded-lg border border-velo-border bg-velo-bg/40 p-1">
        {entries.map((entry, index) => {
          const ticked = chosen.has(entry.id)
          return (
            <label
              key={entry.id}
              className={`app-no-drag relative flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-xs ring-1 transition-colors ring-inset has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-velo-accent-hover ${
                ticked
                  ? 'bg-velo-accent/20 text-velo-text ring-velo-accent/60 hover:bg-velo-accent/25'
                  : 'text-velo-muted ring-transparent hover:bg-velo-card hover:text-velo-text'
              }`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={ticked}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? entries.filter((item) => chosen.has(item.id) || item.id === entry.id).map((item) => item.id)
                      : selected.filter((id) => id !== entry.id)
                  )
                }
              />
              <span
                aria-hidden="true"
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                  ticked ? 'border-velo-accent bg-velo-accent text-white' : 'border-velo-muted/60 bg-transparent'
                }`}
              >
                {ticked ? <CheckIcon size={12} /> : null}
              </span>
              <span
                className={`w-5 shrink-0 text-right tabular-nums ${ticked ? 'font-semibold text-velo-accent-hover' : 'text-velo-muted'}`}
              >
                {index + 1}
              </span>
              <span className={`min-w-0 flex-1 truncate ${ticked ? 'font-semibold' : ''}`} title={entry.title}>
                {entry.title}
              </span>
              {entry.durationSeconds !== null ? (
                <span className={`shrink-0 tabular-nums ${ticked ? 'text-velo-text' : 'text-velo-muted'}`}>
                  {formatMediaDuration(entry.durationSeconds)}
                </span>
              ) : null}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
