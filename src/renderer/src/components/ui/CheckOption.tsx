import type { ReactNode } from 'react'
import { CheckIcon } from './Icons'

/** The tick box: filled with the accent colour and a tick when on, an outline when off. */
export function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
        checked ? 'border-velo-accent bg-velo-accent text-white' : 'border-velo-muted/60 bg-transparent'
      }`}
    >
      {checked ? <CheckIcon size={12} /> : null}
    </span>
  )
}

interface CheckOptionProps {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** Small icon shown after the tick box. */
  icon?: ReactNode
  /** Smaller second line under the label. */
  description?: ReactNode
  children: ReactNode
}

/**
 * A selectable row in the same style as the playlist list: a highlighted, ringed row with a filled
 * tick box when chosen, bold text, and a soft hover. The real checkbox stays in the page (hidden
 * visually) so keyboard and screen readers work as before.
 */
export function CheckOption({ checked, onChange, disabled = false, icon, description, children }: CheckOptionProps) {
  return (
    <label
      className={`app-no-drag relative flex min-w-0 items-center gap-2.5 rounded-md px-2.5 py-2 text-xs ring-1 transition-colors ring-inset has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-velo-accent-hover ${
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
      } ${
        checked
          ? 'bg-velo-accent/20 text-velo-text ring-velo-accent/60 hover:bg-velo-accent/25'
          : 'text-velo-muted ring-velo-border hover:bg-velo-card hover:text-velo-text'
      }`}
    >
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <CheckMark checked={checked} />
      {icon !== undefined ? <span className={`shrink-0 ${checked ? 'text-velo-accent-hover' : ''}`}>{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className={`block min-w-0 truncate ${checked ? 'font-semibold' : ''}`}>{children}</span>
        {description !== undefined ? (
          <span className="mt-0.5 block text-[11px] font-normal text-velo-muted">{description}</span>
        ) : null}
      </span>
    </label>
  )
}
