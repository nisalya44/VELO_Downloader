/** System follows Windows; the choice also sets the colour scheme websites see. */
export type ThemeChoice = 'system' | 'dark' | 'light'

export interface DownloadFolderView {
  /** Where new downloads are saved. */
  path: string
  isDefault: boolean
}

/** Saved settings the main process owns. The UI never supplies a path itself. */
export interface SettingsApi {
  getDownloadFolder(): Promise<DownloadFolderView>
  /** Opens the system folder picker. Returns the folder in use afterwards. */
  chooseDownloadFolder(): Promise<DownloadFolderView>
  resetDownloadFolder(): Promise<DownloadFolderView>
  setTheme(theme: ThemeChoice): void
}
