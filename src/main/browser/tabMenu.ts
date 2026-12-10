import { Menu } from 'electron'
import type { TabManager } from './TabManager'

/**
 * The right-click menu of a tab. It is a native menu because website views are drawn above
 * VELO's own interface and would cover a menu made in HTML.
 */
export function showTabMenu(tabs: TabManager, id: string): void {
  const state = tabs.getTabMenuState(id)
  if (state === null) return
  Menu.buildFromTemplate([
    { label: 'New tab to the right', enabled: state.canAdd, click: () => tabs.newTabToTheRight(id) },
    { type: 'separator' },
    { label: 'Reload', enabled: state.canReload, click: () => tabs.reloadTab(id) },
    { label: 'Duplicate', enabled: state.canAdd, click: () => tabs.duplicateTab(id) },
    { label: state.pinned ? 'Unpin' : 'Pin', click: () => tabs.togglePinned(id) },
    { label: state.muted ? 'Unmute site' : 'Mute site', enabled: state.canMute, click: () => tabs.toggleSiteMuted(id) },
    { type: 'separator' },
    { label: 'Close', click: () => tabs.closeTab(id) },
    { label: 'Close other tabs', enabled: state.canCloseOthers, click: () => tabs.closeOtherTabs(id) },
    { label: 'Close tabs to the right', enabled: state.canCloseRight, click: () => tabs.closeTabsToTheRight(id) }
  ]).popup()
}
