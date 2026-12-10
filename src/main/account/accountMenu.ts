import { Menu, type MenuItemConstructorOptions } from 'electron'
import type { GoogleAccountService } from './GoogleAccountService.ts'

/**
 * The account button's menu. It is a native menu because website views are drawn above VELO's
 * own interface and would cover a menu made in HTML (the tab menu works the same way).
 */
export function showAccountMenu(service: GoogleAccountService): void {
  const state = service.getState()
  const template: MenuItemConstructorOptions[] = []

  if (state.status === 'signed-in') {
    template.push(
      { label: state.profile.name, enabled: false },
      { label: state.profile.email, enabled: false },
      { type: 'separator' },
      { label: 'Sign out of VELO', click: () => void service.signOut() }
    )
  } else if (state.status === 'signing-in') {
    template.push(
      { label: 'Waiting for Google in your browser...', enabled: false },
      { label: 'Cancel sign-in', click: () => service.cancelSignIn() }
    )
  } else {
    template.push({ label: 'Sign in to VELO with Google', click: () => void service.signIn() })
  }

  Menu.buildFromTemplate(template).popup()
}
