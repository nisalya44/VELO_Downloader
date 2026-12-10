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
    <header className="velo-titlebar app-drag flex h-10 shrink-0 items-center pr-[140px] pl-2">
      {/* Sits directly above the side rail, so the logo and the rail read as one column. */}
      <div className="flex w-12 shrink-0 items-center justify-center" title="VELO">
        <VeloMark size={22} />
      </div>
      <div className="w-2 shrink-0" />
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
