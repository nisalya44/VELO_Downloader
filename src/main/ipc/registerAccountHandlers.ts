import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import type { AccountState } from '@shared/account'
import { IpcChannels } from '@shared/ipc-channels'
import type { GoogleAccountService } from '../account/GoogleAccountService'
import { showAccountMenu } from '../account/accountMenu'
import type { AppWindow } from '../window/AppWindow'

/**
 * Account commands from the trusted UI. Every handler checks that the sender is the UI view's
 * top frame. None of them accepts a payload: the renderer can only ask for sign-in, never supply
 * an address, token or profile.
 */
export function registerAccountHandlers(appWindow: AppWindow, account: GoogleAccountService): void {
  const isTrusted = (event: IpcMainEvent | IpcMainInvokeEvent): boolean =>
    appWindow.isUiSender(event.sender) && event.senderFrame?.parent === null

  const requireTrusted = (event: IpcMainInvokeEvent): void => {
    if (!isTrusted(event)) throw new Error('Untrusted IPC sender')
  }

  ipcMain.handle(IpcChannels.accountGetState, (event): AccountState => {
    requireTrusted(event)
    return account.getState()
  })

  ipcMain.handle(IpcChannels.accountSignIn, (event): AccountState => {
    requireTrusted(event)
    // The flow runs for as long as the user takes in their browser; progress arrives as events.
    void account.signIn()
    return account.getState()
  })

  ipcMain.handle(IpcChannels.accountCancelSignIn, (event): AccountState => {
    requireTrusted(event)
    return account.cancelSignIn()
  })

  ipcMain.handle(IpcChannels.accountSignOut, (event): Promise<AccountState> => {
    requireTrusted(event)
    return account.signOut()
  })

  ipcMain.on(IpcChannels.accountShowMenu, (event) => {
    if (!isTrusted(event)) return
    showAccountMenu(account)
  })
}
