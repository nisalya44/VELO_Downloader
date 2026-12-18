import { app, ipcMain, type IpcMainEvent } from 'electron'
import { appMenuAnchorSchema, appMenuCommandSchema, type AppMenuCommand } from '@shared/appMenu'
import { IpcChannels } from '@shared/ipc-channels'
import type { WindowContext, WindowHub } from '../window/WindowHub'
import { showWelcome } from '../welcome/firstRun'

/**
 * The three-dots VELO menu. A window's UI may open or close its own menu and run its entries (for
 * keyboard shortcuts such as Ctrl+N); the menu view may close itself or pick one of a fixed list of
 * entries. Both senders are checked, and every payload is validated.
 */
export function registerAppMenuHandlers(hub: WindowHub): void {
  const fromUi = (event: IpcMainEvent): WindowContext | null =>
    event.senderFrame?.parent === null ? hub.contextForSender(event.sender) : null

  const fromMenu = (event: IpcMainEvent): WindowContext | null =>
    event.senderFrame?.parent === null ? hub.contextForMenuSender(event.sender) : null

  ipcMain.on(IpcChannels.appMenuToggle, (event, payload: unknown) => {
    const context = fromUi(event)
    const parsed = appMenuAnchorSchema.safeParse(payload)
    if (context !== null && parsed.success) context.window.appMenu.toggle(parsed.data)
  })

  ipcMain.on(IpcChannels.appMenuClose, (event) => {
    ;(fromUi(event) ?? fromMenu(event))?.window.appMenu.close()
  })

  ipcMain.on(IpcChannels.appMenuRun, (event, payload: unknown) => {
    const context = fromMenu(event) ?? fromUi(event)
    const parsed = appMenuCommandSchema.safeParse(payload)
    if (context === null || !parsed.success) return
    context.window.appMenu.close()
    runCommand(parsed.data, context, hub)
  })
}

function runCommand(command: AppMenuCommand, context: WindowContext, hub: WindowHub): void {
  const { window, tabs } = context
  switch (command) {
    case 'new-tab':
      // An empty new tab moves the keyboard to the address bar and shows the browser by itself.
      tabs.newTab()
      return
    case 'new-window':
      hub.open(false)
      return
    case 'new-incognito':
      hub.open(true)
      return
    case 'history':
      window.focusUi()
      window.sendToUi({ type: 'command', command: 'open-history' })
      return
    case 'downloads':
      window.focusUi()
      window.sendToUi({ type: 'command', command: 'open-downloads' })
      return
    case 'delete-browsing-data':
      // Clearing lives on the History page (Clear all history / clear by type).
      window.focusUi()
      window.sendToUi({ type: 'command', command: 'open-history' })
      return
    case 'settings':
      window.focusUi()
      window.sendToUi({ type: 'command', command: 'open-settings' })
      return
    case 'feature-guide':
      showWelcome()
      return
    case 'exit':
      // Exit closes all of VELO, through the normal shutdown path so downloads and storage close safely.
      app.quit()
      return
  }
}
