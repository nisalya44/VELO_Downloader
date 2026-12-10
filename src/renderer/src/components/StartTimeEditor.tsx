import { useState } from 'react'
import { fromLocalInputValue, toLocalInputValue } from '@shared/schedule'
import { suggestedStart } from './StartLaterField'
import { fieldClass } from './ui/primitives'

interface StartTimeEditorProps {
  /** The download's current start time, if it has one. */
  current: number | null
  onSave: (startAt: number) => Promise<void>
  onRemove: () => Promise<void>
  onClose: () => void
}

/** Inline editor on a download card: pick when this download should start. */
export function StartTimeEditor({ current, onSave, onRemove, onClose }: StartTimeEditorProps) {
  const [value, setValue] = useState(() => toLocalInputValue(current ?? suggestedStart(Date.now())))
  const [busy, setBusy] = useState(false)
  const picked = fromLocalInputValue(value)

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app-no-drag mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-velo-border bg-velo-surface px-3 py-2.5">
      <label className="flex items-center gap-2 text-xs text-velo-muted">
        Start at
        <input
          type="datetime-local"
          aria-label="Start date and time"
          value={value}
          min={toLocalInputValue(Date.now())}
          disabled={busy}
          onChange={(event) => setValue(event.target.value)}
          className={`${fieldClass} [color-scheme:dark]`}
        />
      </label>
      <button
        type="button"
        disabled={busy || picked === null}
        onClick={() => picked !== null && void run(() => onSave(picked))}
        className="inline-flex h-8 items-center rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-3 text-xs font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? 'Saving...' : 'Schedule'}
      </button>
      {current !== null ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(onRemove)}
          className="inline-flex h-8 items-center rounded-lg border border-velo-border px-3 text-xs text-velo-muted transition-colors hover:text-velo-text disabled:opacity-50"
        >
          Remove start time
        </button>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={onClose}
        className="inline-flex h-8 items-center rounded-lg px-2 text-xs text-velo-muted transition-colors hover:text-velo-text"
      >
        Close
      </button>
      <p className="basis-full text-[11px] leading-relaxed text-velo-muted">
        The download pauses now and continues at that time. VELO must be open, and the computer awake, then.
      </p>
    </div>
  )
}
