import type { ReactNode } from 'react'
import { AlertIcon } from './ui/Icons'

/** The ads of a detection list, folded away under their own warning heading. */
export function AdSection({ count, children }: { count: number; children: ReactNode }) {
  if (count === 0) return null
  return (
    <details className="rounded-lg border border-velo-warning/40 bg-velo-warning/10">
      <summary className="app-no-drag flex cursor-pointer items-center gap-2 px-3 py-2.5 text-xs font-semibold text-velo-text">
        <AlertIcon size={14} className="shrink-0" />
        Ads detected ({count})
      </summary>
      <div className="space-y-2 px-2 pb-2">
        <p className="px-1 text-[11px] leading-relaxed text-velo-muted">
          Likely advertising, kept apart from the page's own content.
        </p>
        {children}
      </div>
    </details>
  )
}
