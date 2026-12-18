import { z } from 'zod'

/** Everything the VELO menu (the three-dots button) can ask the main process to do. */
export const appMenuCommands = [
  'new-tab',
  'new-window',
  'new-incognito',
  'history',
  'downloads',
  'delete-browsing-data',
  'settings',
  'feature-guide',
  'exit'
] as const

export type AppMenuCommand = (typeof appMenuCommands)[number]

/** Where the menu button sits in the UI view, so the menu can open right under it (CSS px). */
export interface AppMenuAnchor {
  x: number
  y: number
  width: number
  height: number
}

const coordinate = z.number().min(0).max(32768)

export const appMenuAnchorSchema = z.strictObject({
  x: coordinate,
  y: coordinate,
  width: coordinate,
  height: coordinate
})

export const appMenuCommandSchema = z.enum(appMenuCommands)

/** window.velo.appMenu. The button (main UI) uses toggle/onStateChange; the menu overlay uses the rest. */
export interface AppMenuApi {
  /** Opens the menu under the given button rectangle, or closes it when it is already open. */
  toggle(anchor: AppMenuAnchor): void
  /** Closes the menu without doing anything. */
  close(): void
  /** Runs one menu entry; the menu closes first. */
  run(command: AppMenuCommand): void
  /** The main UI hears when the menu opens or closes (drives the dots-to-logo animation). */
  onStateChange(listener: (open: boolean) => void): () => void
  /** The menu overlay hears where to draw itself each time it opens. */
  onOpen(listener: (anchor: AppMenuAnchor) => void): () => void
}
