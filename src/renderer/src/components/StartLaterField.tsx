import { fromLocalInputValue, toLocalInputValue } from '@shared/schedule'
import { describeWhen } from '../lib/scheduleFormat'
import { ClockIcon } from './ui/Icons'
import { fieldClass } from './ui/primitives'
import { CheckOption } from './ui/CheckOption'

/** A suggested start time: the next full hour, and never closer than ten minutes from now. */
export function suggestedStart(now: number): number {
  const next = new Date(now)
  next.setMinutes(0, 0, 0)
  next.setHours(next.getHours() + 1)
  if (next.getTime() - now < 10 * 60_000) next.setHours(next.getHours() + 1)
  return next.getTime()
}

interface StartLaterFieldProps {
  /** Epoch ms to start at, or null to start right away. */
  value: number | null
  onChange: (value: number | null) => void
  disabled?: boolean
}

/** "Start later": hold the download and begin it at a chosen date and time. */
export function StartLaterField({ value, onChange, disabled = false }: StartLaterFieldProps) {
  const later = value !== null
  return (
    <div className="app-no-drag text-xs text-velo-text">
      <CheckOption
        checked={later}
        disabled={disabled}
        onChange={(checked) => onChange(checked ? suggestedStart(Date.now()) : null)}
        icon={<ClockIcon size={14} />}
      >
        Start at a set time
      </CheckOption>
      {later ? (
        <div className="mt-2 space-y-1.5 pl-2">
          <input
            type="datetime-local"
            aria-label="Start date and time"
            value={toLocalInputValue(value)}
            min={toLocalInputValue(Date.now())}
            disabled={disabled}
            onChange={(event) => onChange(fromLocalInputValue(event.target.value))}
            className={`${fieldClass} w-full [color-scheme:dark]`}
          />
          <p className="text-[11px] leading-relaxed text-velo-muted">
            Starts {describeWhen(value, Date.now())}. VELO must be open, and the computer awake, at that time.
          </p>
        </div>
      ) : null}
    </div>
  )
}
