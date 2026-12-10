import type { ReactNode } from 'react'

/** Shared input styling for text fields and selects. */
export const fieldClass =
  'app-no-drag h-9 rounded-lg border border-velo-border bg-velo-card px-3 text-sm text-velo-text outline-none transition-colors select-text placeholder:text-velo-muted focus:border-velo-accent [color-scheme:dark]'

interface IconButtonProps {
  label: string
  onClick?: () => void
  disabled?: boolean
  active?: boolean
  className?: string
  children: ReactNode
}

export function IconButton({ label, onClick, disabled = false, active = false, className = '', children }: IconButtonProps) {
  const state = active ? 'bg-velo-accent/20 text-velo-accent-hover' : 'text-velo-muted'
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`app-no-drag inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors enabled:hover:bg-velo-card enabled:hover:text-velo-text disabled:cursor-not-allowed disabled:opacity-40 ${state} ${className}`}
    >
      {children}
    </button>
  )
}

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'border-velo-border bg-velo-card text-velo-muted',
  accent: 'border-velo-accent/40 bg-velo-accent/10 text-velo-accent-hover',
  success: 'border-velo-success/40 bg-velo-success/10 text-velo-success',
  warning: 'border-velo-warning/40 bg-velo-warning/10 text-velo-warning',
  danger: 'border-velo-danger/40 bg-velo-danger/10 text-velo-danger'
}

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium tracking-wider whitespace-nowrap uppercase ${BADGE_TONES[tone]}`}
    >
      {children}
    </span>
  )
}

/** Marks a control or feature whose behaviour arrives in a later development phase. */
export function PhaseBadge({ phase }: { phase: number }) {
  return <Badge tone="warning">Phase {phase}</Badge>
}

interface PageHeaderProps {
  title: string
  subtitle?: string
  actions?: ReactNode
}

export function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-velo-border px-8 py-6">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-velo-text">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-velo-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return <section className={`rounded-xl border border-velo-border bg-velo-card ${className}`}>{children}</section>
}

interface EmptyStateProps {
  icon: ReactNode
  title: string
  body: string
  children?: ReactNode
}

export function EmptyState({ icon, title, body, children }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-velo-border bg-velo-card text-velo-muted">
        {icon}
      </div>
      <h2 className="mt-5 text-base font-semibold text-velo-text">{title}</h2>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-velo-muted">{body}</p>
      {children ? <div className="mt-5">{children}</div> : null}
    </div>
  )
}

interface SwitchProps {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
}

export function Switch({ checked, onChange, label }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`app-no-drag relative h-6 w-11 shrink-0 rounded-full border transition-colors ${
        checked ? 'border-velo-accent bg-velo-accent' : 'border-velo-border bg-velo-surface'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-velo-text transition-transform ${
          checked ? 'translate-x-[18px]' : 'translate-x-0'
        }`}
      />
    </button>
  )
}