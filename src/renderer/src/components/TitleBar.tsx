import { isIncognitoWindow } from '../lib/windowMode'
import { AccountButton } from './AccountButton'
import { AppMenuButton } from './appMenu/AppMenuButton'
import { TabStrip } from './TabStrip'
import { VeloMark } from './VeloMark'

/**
 * Custom title bar. The native Windows caption buttons are drawn over the right
 * edge by Electron (titleBarOverlay), hence the right padding. Empty space is the drag area;
 * every interactive child opts out with app-no-drag.
 */
export function TitleBar() {
  return (
    <header className="velo-titlebar app-drag flex h-10 shrink-0 items-center border-b border-velo-border bg-velo-bg pr-[140px] pl-3">
      <div className="flex shrink-0 items-center gap-2.5 pr-4">
        <VeloMark />
        <span className="text-[13px] font-semibold tracking-[0.22em] text-velo-text">VELO</span>
      </div>
      <TabStrip />
      <div className="h-full min-w-4 flex-1" />
      {isIncognitoWindow ? (
        <span
          title="Incognito window: pages here stay out of your history"
          className="ml-2 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-velo-accent/40 bg-velo-accent/10 px-3 text-xs font-medium text-velo-accent-hover"
        >
          <VeloMark size={14} />
          Incognito
        </span>
      ) : (
        <AccountButton />
      )}
      <AppMenuButton />
    </header>
  )
}
