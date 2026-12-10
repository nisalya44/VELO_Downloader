import { constants as fsConstants, lstatSync, realpathSync } from 'node:fs'
import {
  copyFile,
  lstat,
  link,
  mkdir,
  open,
  realpath,
  rename,
  rm,
  unlink
} from 'node:fs/promises'
import { createHash } from 'node:crypto'
import * as path from 'node:path'

export interface DownloadFilePaths {
  /** Absolute final destination path. */
  filePath: string
  /** Absolute temporary path used until the transfer is finalized. */
  partialPath: string
}

export interface ExistingDownloadFilePaths {
  filePath: string | null
  partialPath: string | null
}

export interface DownloadFileManagerOptions {
  /** Maximum number of filename collision variants to inspect. */
  maxNameAttempts?: number
  /** Download folders used earlier. Files already saved there stay usable. */
  previousDirectories?: readonly string[]
}

/**
 * Owns paths and filesystem transitions for VELO's direct downloads.
 *
 * Managed files sit directly in the configured download directory, or one level down in a
 * group folder (a playlist, a set of pictures, a file with its captions).
 * The folder can be changed; earlier folders stay known so their files can still be opened or resumed.
 * Existing persisted paths are validated before they are touched. Partial files
 * are never followed through symlinks, and finalization never overwrites an
 * existing destination.
 */
export class DownloadFileManager {
  private configuredDirectory: string
  private readonly knownRoots = new Set<string>()
  private readonly maxNameAttempts: number
  private rootPromise: Promise<string> | null = null

  constructor(directory: string, options: DownloadFileManagerOptions = {}) {
    if (typeof directory !== 'string' || directory.trim() === '') {
      throw new TypeError('Download directory must be a non-empty path.')
    }

    this.configuredDirectory = path.resolve(directory)
    this.maxNameAttempts = options.maxNameAttempts ?? 1000
    for (const previous of options.previousDirectories ?? []) {
      // Saved file paths are canonical, so the canonical form of an earlier folder is needed too.
      this.knownRoots.add(path.resolve(previous))
      try {
        this.knownRoots.add(realpathSync(previous))
      } catch {
        // Gone or on a drive that is not connected.
      }
    }

    if (!Number.isInteger(this.maxNameAttempts) || this.maxNameAttempts < 1) {
      throw new RangeError('maxNameAttempts must be a positive integer.')
    }
  }

  /**
   * Sends new downloads to another folder. It must be writable, and nothing changes when it is not.
   * Returns the canonical path now in use.
   */
  async setDirectory(directory: string): Promise<string> {
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) {
      throw new TypeError('Download directory must be an absolute path.')
    }
    await mkdir(directory, { recursive: true })
    const root = await realpath(directory)
    const probe = path.join(root, `.velo-write-test-${process.pid}-${Date.now()}`)
    await (await open(probe, 'wx')).close()
    await unlink(probe)

    this.configuredDirectory = root
    this.rootPromise = Promise.resolve(root)
    this.knownRoots.add(root)
    return root
  }

  /** The folder new downloads go to, whether or not it can be reached right now. */
  get directory(): string {
    return this.configuredDirectory
  }

  /**
   * Creates a new folder for downloads that belong together and returns its name. An existing
   * folder is never reused: a second download of the same list gets "Name (1)".
   */
  async createFolder(title: string): Promise<string> {
    const root = await this.getRoot()
    const base = sanitizeFolderName(title)

    for (let attempt = 0; attempt < this.maxNameAttempts; attempt += 1) {
      const name = numberedName(base, '', attempt)
      try {
        await mkdir(path.join(root, name))
        return name
      } catch (error) {
        if (!isNodeError(error, 'EEXIST')) throw error
      }
    }

    throw new Error('Unable to create a unique download folder.')
  }

  /** Validates a stored path and returns it resolved. Throws when VELO does not manage it. */
  async resolveManagedFile(filePath: string): Promise<string> {
    return this.validateManagedPath(await this.getRoots(), filePath).path
  }

  /**
   * Allocate a fresh destination or validate paths already stored in a record.
   * A fresh .part file is created exclusively to prevent two jobs from sharing
   * the same path. The caller should persist the returned paths before transfer.
   */
  async prepare(
    fileName: string,
    existing: ExistingDownloadFilePaths = { filePath: null, partialPath: null },
    folder?: string,
    /** A path of the same job: a replacement name is then allocated in that download folder. */
    near?: string
  ): Promise<DownloadFilePaths> {

    if ((existing.filePath === null) !== (existing.partialPath === null)) {
      throw new Error('Persisted download destination and partial paths must be set together.')
    }

    if (existing.filePath !== null && existing.partialPath !== null) {
      const paths = this.validatePair(await this.getRoots(), existing.filePath, existing.partialPath)
      // The group folder may have been deleted since this download was queued.
      await mkdir(path.dirname(paths.partialPath), { recursive: true })
      await this.assertRegularFileOrMissing(paths.partialPath)

      if (await this.pathExists(paths.filePath)) {
        // The saved name has been taken since: another download of the same video finished, or a copy was
        // put there. Never overwrite it. Carry on under the next free "Name (1)", "Name (2)"... instead.
        return this.moveToFreeName(paths)
      }

      try {
        const handle = await open(paths.partialPath, 'wx', 0o600)
        await handle.close()
      } catch (error) {
        if (!isNodeError(error, 'EEXIST')) throw error
        // A valid partial file already exists and can be inspected by the worker.
      }

      return paths
    }

    const root = near === undefined ? await this.getRoot() : this.validateManagedPath(await this.getRoots(), near).root
    let directory = root
    let safeName = sanitizeDownloadFileName(fileName)
    if (folder !== undefined) {
      const folderName = sanitizeFolderName(folder)
      directory = path.join(root, folderName)
      await mkdir(directory, { recursive: true })
      // Folder and file together stay as short as a lone file name, for the Windows path limit.
      safeName = shortenFileName(safeName, MAX_NAME_LENGTH - folderName.length - 1)
    }
    const parsed = path.parse(safeName)
    // Counted from the plain name, so a taken "Name (1)" becomes "Name (2)", not "Name (1) (1)".
    const base = numberedBase(parsed.name)

    for (let attempt = 0; attempt < this.maxNameAttempts; attempt += 1) {
      const candidateName = attempt === 0
        ? safeName
        : numberedName(base, parsed.ext, attempt)
      const filePath = this.validateManagedPath([root], path.join(directory, candidateName)).path
      const partialPath = `${filePath}.part`

      if (await this.pathExists(filePath)) continue

      try {
        const handle = await open(partialPath, 'wx', 0o600)
        await handle.close()
        return { filePath, partialPath }
      } catch (error) {
        if (isNodeError(error, 'EEXIST')) continue
        throw error
      }
    }

    throw new Error('Unable to allocate a unique download filename.')
  }

  /** Returns the size of a regular partial file, or null when it does not exist. */
  async getPartialSize(partialPath: string): Promise<number | null> {
    const safePath = this.validateManagedPath(await this.getRoots(), partialPath, '.part').path

    try {
      const info = await lstat(safePath)
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error('The partial download path is not a regular file.')
      }
      return info.size
    } catch (error) {
      if (isNodeError(error, 'ENOENT')) return null
      throw error
    }
  }

  /** Truncate a partial file to zero bytes and flush the change to disk. */
  async truncatePartial(partialPath: string): Promise<void> {
    const safePath = this.validateManagedPath(await this.getRoots(), partialPath, '.part').path
    await this.assertRegularFileOrMissing(safePath)

    const handle = await open(safePath, 'r+')
    try {
      await handle.truncate(0)
      await handle.sync()
    } finally {
      await handle.close()
    }
  }

  /**
   * Publish a completed partial file without replacing an existing destination.
   * The normal path is an atomic hard-link + unlink on the same filesystem.
   * Filesystems without hard-link support use an exclusive copy as a fallback.
   * Returns the final path, which may have a numeric suffix after a collision.
   */
  async finalize(partialPath: string, filePath: string): Promise<string> {
    const roots = await this.getRoots()
    const safePartial = this.validateManagedPath(roots, partialPath, '.part').path
    const safeFinal = this.validatePair(roots, filePath, partialPath).filePath

    const partialInfo = await lstat(safePartial)
    if (partialInfo.isSymbolicLink() || !partialInfo.isFile()) {
      throw new Error('Cannot finalize a partial path that is not a regular file.')
    }

    const parsed = path.parse(safeFinal)
    // Counted from the plain name, so "Name (1)" that is taken becomes "Name (2)", not "Name (1) (1)".
    const base = numberedBase(parsed.name)
    for (let attempt = 0; attempt < this.maxNameAttempts; attempt += 1) {
      const targetPath = attempt === 0
        ? safeFinal
        : path.join(parsed.dir, numberedName(base, parsed.ext, attempt))

      try {
        await link(safePartial, targetPath)
        try {
          await unlink(safePartial)
        } catch (error) {
          await unlink(targetPath).catch(() => undefined)
          throw error
        }
        return targetPath
      } catch (error) {
        if (isNodeError(error, 'EEXIST')) continue
        if (!isLinkUnsupported(error)) throw error

        try {
          await copyFile(safePartial, targetPath, fsConstants.COPYFILE_EXCL)
          try {
            await unlink(safePartial)
          } catch (unlinkError) {
            await unlink(targetPath).catch(() => undefined)
            throw unlinkError
          }
          return targetPath
        } catch (copyError) {
          if (isNodeError(copyError, 'EEXIST')) continue
          throw copyError
        }
      }
    }

    throw new Error('Unable to finalize the download without overwriting an existing file.')
  }

  /** Delete only the managed .part file. The final destination is never removed. */
  async removePartial(partialPath: string | null): Promise<void> {
    if (partialPath === null) return

    const safePath = this.validateManagedPath(await this.getRoots(), partialPath, '.part').path
    try {
      const info = await lstat(safePath)
      if (info.isDirectory()) {
        throw new Error('Refusing to remove a directory as a partial download.')
      }
      // unlink removes a symlink itself, never its target.
      await unlink(safePath)
    } catch (error) {
      if (!isNodeError(error, 'ENOENT')) throw error
    }
  }

  /**
   * Private scratch directory for one extraction-engine job. It sits next to the
   * .part file and holds yt-dlp's intermediate streams so a paused job can resume.
   */
  async prepareWorkDirectory(partialPath: string): Promise<string> {
    const { path: safePartial, root } = this.validateManagedPath(await this.getRoots(), partialPath, '.part')
    const directory = workDirectoryPath(root, safePartial)

    try {
      const info = await lstat(directory)
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new Error('The extraction work path is not a regular directory.')
      }
    } catch (error) {
      if (!isNodeError(error, 'ENOENT')) throw error
      await mkdir(directory, { mode: 0o700 })
    }
    return directory
  }

  /** Delete a job's scratch directory. Never follows a symlink. */
  async removeWorkDirectory(partialPath: string | null): Promise<void> {
    if (partialPath === null) return

    const { path: safePartial, root } = this.validateManagedPath(await this.getRoots(), partialPath, '.part')
    const directory = workDirectoryPath(root, safePartial)

    try {
      const info = await lstat(directory)
      if (info.isSymbolicLink()) {
        await unlink(directory)
        return
      }
      if (!info.isDirectory()) return
      await rm(directory, { recursive: true, force: true })
    } catch (error) {
      if (!isNodeError(error, 'ENOENT')) throw error
    }
  }

  /** Canonical directory used for all managed downloads. */
  async getDirectory(): Promise<string> {
    return this.getRoot()
  }

  private async getRoot(): Promise<string> {
    if (!this.rootPromise) {
      this.rootPromise = (async () => {
        await mkdir(this.configuredDirectory, { recursive: true })
        return realpath(this.configuredDirectory)
      })().catch((error) => {
        this.rootPromise = null
        throw error
      })
    }
    const root = await this.rootPromise
    // The folder sits where the person can delete it while VELO runs, so it is made again.
    await mkdir(root, { recursive: true })
    return root
  }

  /** The current folder first (when reachable: a removed drive must not block older files), then earlier ones. */
  private async getRoots(): Promise<string[]> {
    const current = await this.getRoot().catch(() => null)
    if (current !== null) this.knownRoots.add(current)
    // Deepest first, so a file is matched to its own folder when one download folder sits inside another.
    return [...this.knownRoots].sort((a, b) => b.length - a.length)
  }

  private validatePair(roots: readonly string[], filePath: string, partialPath: string): DownloadFilePaths {
    const safeFile = this.validateManagedPath(roots, filePath).path
    const safePartial = this.validateManagedPath(roots, partialPath, '.part').path
    if (safePartial !== `${safeFile}.part`) {
      throw new Error('The partial download path must be the final path followed by .part.')
    }
    return { filePath: safeFile, partialPath: safePartial }
  }

  private validateManagedPath(
    roots: readonly string[],
    candidate: string,
    requiredSuffix?: string
  ): { path: string; root: string } {
    if (typeof candidate !== 'string' || candidate.trim() === '' || !path.isAbsolute(candidate)) {
      throw new Error('Persisted download paths must be absolute paths.')
    }

    const resolved = path.resolve(candidate)
    const parent = path.dirname(resolved)
    const root = roots.find((entry) => {
      const relative = path.relative(entry, resolved)
      if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        return false
      }
      return path.relative(entry, parent) === '' || path.relative(entry, path.dirname(parent)) === ''
    })
    if (root === undefined) {
      throw new Error('Download path is outside the configured download directory.')
    }

    // A group folder swapped for a link would lead writes outside the download directory.
    if (path.relative(root, parent) !== '' && lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('Download path is outside the configured download directory.')
    }

    if (requiredSuffix && !resolved.endsWith(requiredSuffix)) {
      throw new Error(`Managed partial paths must end with ${requiredSuffix}.`)
    }

    return { path: resolved, root }
  }

  /**
   * Picks the next free numbered name for a download whose saved name is now taken. A partial file that
   * already holds data (and the extraction scratch folder beside it) moves along, so a resumable
   * download keeps its progress. Nothing is ever replaced.
   */
  private async moveToFreeName(current: DownloadFilePaths): Promise<DownloadFilePaths> {
    const { root } = this.validateManagedPath(await this.getRoots(), current.filePath)
    const parsed = path.parse(current.filePath)
    const base = numberedBase(parsed.name)

    for (let attempt = 0; attempt < this.maxNameAttempts; attempt += 1) {
      const filePath = path.join(parsed.dir, numberedName(base, parsed.ext, attempt))
      const partialPath = `${filePath}.part`
      if (filePath === current.filePath) continue
      if (await this.pathExists(filePath)) continue

      try {
        if (await this.pathExists(current.partialPath)) {
          await moveWithoutReplacing(current.partialPath, partialPath)
          const oldWork = workDirectoryPath(root, current.partialPath)
          const newWork = workDirectoryPath(root, partialPath)
          if ((await this.pathExists(oldWork)) && !(await this.pathExists(newWork))) {
            await rename(oldWork, newWork).catch(() => undefined)
          }
        } else {
          const handle = await open(partialPath, 'wx', 0o600)
          await handle.close()
        }
        return { filePath, partialPath }
      } catch (error) {
        // Another download claimed this name a moment ago: try the next one.
        if (isNodeError(error, 'EEXIST')) continue
        throw error
      }
    }

    throw new Error('Unable to allocate a unique download filename.')
  }

  private async assertRegularFileOrMissing(filePath: string): Promise<void> {
    try {
      const info = await lstat(filePath)
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error('The partial download path is not a regular file.')
      }
    } catch (error) {
      if (!isNodeError(error, 'ENOENT')) throw error
    }
  }

  private async pathExists(filePath: string): Promise<boolean> {
    try {
      await lstat(filePath)
      return true
    } catch (error) {
      if (isNodeError(error, 'ENOENT')) return false
      throw error
    }
  }
}

/**
 * Scratch directory path for a job. The name is a short hash of the .part file name, never the
 * title itself: yt-dlp writes long intermediate names inside it, and a title-based directory
 * pushed the full path past the 260-character Windows limit ("unable to open for writing").
 */
function workDirectoryPath(root: string, safePartial: string): string {
  // Scratch folders always sit in the root, which keeps their long paths short. For a file in the root
  // the relative path is just its name, so jobs paused by earlier versions still find their folder.
  const digest = createHash('sha1').update(path.relative(root, safePartial)).digest('hex').slice(0, 12)
  return path.join(root, `${digest}.work`)
}

/** "Name (3)" -> "Name": the plain name that numbered copies are counted from. */
function numberedBase(name: string): string {
  return name.replace(/ \(\d+\)$/, '') || name
}

/** Attempt 0 is the plain name; later attempts read "Name (1)", "Name (2)"... like Windows does. */
function numberedName(base: string, extension: string, attempt: number): string {
  return attempt === 0 ? `${base}${extension}` : `${base} (${attempt})${extension}`
}

/** Hard-links the file to its new name (which fails with EEXIST rather than replacing), then drops the old name. */
async function moveWithoutReplacing(from: string, to: string): Promise<void> {
  try {
    await link(from, to)
  } catch (error) {
    if (!isLinkUnsupported(error)) throw error
    await copyFile(from, to, fsConstants.COPYFILE_EXCL)
  }
  await unlink(from)
}

/** Sanitize an untrusted media filename into a safe single Windows-compatible filename. */
export function sanitizeDownloadFileName(input: string): string {
  const source = typeof input === 'string' ? input : ''
  let name = source
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()

  if (name === '' || name === '.' || name === '..') name = 'download'

  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(name)) {
    name = `_${name}`
  }

  // Keep paths comfortably below legacy Windows path component limits.
  name = shortenFileName(name, MAX_NAME_LENGTH)

  return name || 'download'
}

const MAX_NAME_LENGTH = 180
const MAX_FOLDER_LENGTH = 60

function shortenFileName(name: string, limit: number): string {
  if (name.length <= limit) return name
  const parsed = path.parse(name)
  const extension = parsed.ext.slice(0, 20)
  return `${parsed.name.slice(0, limit - extension.length)}${extension}`
}

/** A playlist or page title made safe to use as one folder name. */
export function sanitizeFolderName(title: string): string {
  // A few extra characters are allowed so a numbered "Name (12)" is not cut back to "Name".
  const safe = sanitizeDownloadFileName(title)
  const limit = / \(\d+\)$/.test(safe) ? MAX_FOLDER_LENGTH + 7 : MAX_FOLDER_LENGTH
  return safe.slice(0, limit).replace(/[\ud800-\udbff]$/, '').replace(/[. ]+$/, '') || 'download'
}

function isNodeError(error: unknown, code: string): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === code
}

function isLinkUnsupported(error: unknown): boolean {
  return ['EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].some((code) =>
    isNodeError(error, code)
  )
}
