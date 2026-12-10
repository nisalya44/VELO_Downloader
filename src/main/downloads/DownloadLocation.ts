import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { DownloadFolderView } from '../../shared/settings.ts'
import { DownloadFileManager } from './DownloadFileManager.ts'

/** Every download goes into a folder of this name inside the selected location. */
export const DOWNLOADS_FOLDER_NAME = 'VELO_Downloads'

/** The folder used for a selected location. Selecting a VELO_Downloads folder does not nest another. */
export function downloadsFolderIn(location: string): string {
  return basename(location).toLowerCase() === DOWNLOADS_FOLDER_NAME.toLowerCase()
    ? location
    : join(location, DOWNLOADS_FOLDER_NAME)
}

interface SavedLocation {
  /** Null means the default location. */
  current: string | null
  /** Every folder that has held downloads. */
  previous: string[]
}

const MAX_REMEMBERED = 50

function load(file: string): SavedLocation {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Partial<SavedLocation>
    const usable = (entry: unknown): entry is string => typeof entry === 'string' && isAbsolute(entry)
    return {
      current: usable(value.current) ? value.current : null,
      previous: Array.isArray(value.previous) ? value.previous.filter(usable) : []
    }
  } catch {
    // Not written yet, or unreadable: start with the default location.
    return { current: null, previous: [] }
  }
}

/** The person's chosen download folder, saved between runs. */
export class DownloadLocation {
  readonly fileManager: DownloadFileManager
  private saved: SavedLocation
  private readonly file: string
  private readonly defaultDirectory: string
  private readonly isBusy: () => boolean

  constructor(options: {
    file: string
    /** The location used until another is selected. VELO_Downloads is made inside it. */
    defaultDirectory: string
    /** Folders earlier versions saved into, so those files stay usable. */
    legacyDirectories?: readonly string[]
    isBusy: () => boolean
  }) {
    this.file = options.file
    this.defaultDirectory = options.defaultDirectory
    this.isBusy = options.isBusy
    this.saved = load(options.file)
    // A folder saved by an earlier version may not be a VELO_Downloads folder yet.
    if (this.saved.current !== null) this.saved.previous.push(this.saved.current)
    this.fileManager = new DownloadFileManager(downloadsFolderIn(this.saved.current ?? options.defaultDirectory), {
      previousDirectories: [
        ...(options.legacyDirectories ?? []),
        downloadsFolderIn(options.defaultDirectory),
        ...this.saved.previous
      ]
    })
  }

  get view(): DownloadFolderView {
    return { path: this.fileManager.directory, isDefault: this.saved.current === null }
  }

  /** Saves new downloads in VELO_Downloads inside another location. Null goes back to the default. */
  async change(directory: string | null): Promise<DownloadFolderView> {
    // A waiting download has no path yet, so it would silently move, splitting a playlist in two.
    if (this.isBusy()) {
      throw new Error('Wait for current downloads to finish, or pause or cancel them, before changing the folder.')
    }
    const before = await this.fileManager.getDirectory().catch(() => this.fileManager.directory)
    const root = await this.fileManager.setDirectory(downloadsFolderIn(directory ?? this.defaultDirectory))
    this.saved = {
      current: directory === null ? null : root,
      previous: [...new Set([...this.saved.previous, before, root])].slice(-MAX_REMEMBERED)
    }
    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(`${this.file}.tmp`, JSON.stringify(this.saved), 'utf8')
    await rename(`${this.file}.tmp`, this.file)
    return this.view
  }
}
