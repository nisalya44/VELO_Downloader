import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { HistoryEntry, HistoryType } from '../../shared/history.ts'

export const MAX_HISTORY_ENTRIES = 5000
const TYPES: readonly HistoryType[] = ['visit', 'search', 'download', 'activity']
/** The same page reported again this soon (a reload or redirect) is not a new visit. */
const REPEAT_WINDOW_MS = 30_000

function isEntry(value: unknown): value is HistoryEntry {
  const entry = value as Partial<HistoryEntry> | null
  return (
    typeof entry === 'object' && entry !== null &&
    typeof entry.id === 'string' && TYPES.includes(entry.type as HistoryType) &&
    typeof entry.title === 'string' && typeof entry.detail === 'string' &&
    (entry.url === null || typeof entry.url === 'string') && typeof entry.at === 'number'
  )
}

/** VELO's activity history, newest first, kept in one JSON file on this computer. */
export class HistoryStore {
  private entries: HistoryEntry[] = []
  private timer: NodeJS.Timeout | null = null
  private writing: Promise<void> = Promise.resolve()
  private readonly file: string
  private readonly now: () => number

  constructor(file: string, now: () => number = Date.now) {
    this.file = file
    this.now = now
    try {
      const stored: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (!Array.isArray(stored)) throw new Error('not a list')
      this.entries = stored.filter(isEntry).slice(0, MAX_HISTORY_ENTRIES)
    } catch (error) {
      // Missing is normal. A damaged file is set aside rather than overwritten.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        try {
          renameSync(file, `${file}.damaged`)
        } catch {
          // Nothing more can be done; history starts empty.
        }
      }
    }
  }

  list(): HistoryEntry[] {
    return this.entries.map((entry) => ({ ...entry }))
  }

  add(type: HistoryType, title: string, detail: string, url: string | null = null): void {
    const at = this.now()
    const last = this.entries[0]
    if (url !== null && last && last.type === type && last.url === url && at - last.at < REPEAT_WINDOW_MS) return
    this.entries.unshift({ id: randomUUID(), type, title: title.slice(0, 300), detail: detail.slice(0, 2000), url, at })
    if (this.entries.length > MAX_HISTORY_ENTRIES) this.entries.length = MAX_HISTORY_ENTRIES
    this.scheduleSave()
  }

  /** A page's title arrives after its address, so the newest visit to it is renamed. */
  retitle(url: string, title: string): void {
    const entry = this.entries.slice(0, 20).find((item) => item.type === 'visit' && item.url === url)
    if (!entry || title.trim() === '' || entry.title === title) return
    entry.title = title.slice(0, 300)
    this.scheduleSave()
  }

  remove(id: string): void {
    this.entries = this.entries.filter((entry) => entry.id !== id)
    this.scheduleSave()
  }

  clear(type: HistoryType | 'all'): void {
    this.entries = type === 'all' ? [] : this.entries.filter((entry) => entry.type !== type)
    this.scheduleSave()
  }

  /** Writes anything still waiting. Called before VELO closes. */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
      this.save()
    }
    await this.writing
  }

  private scheduleSave(): void {
    if (this.timer !== null) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.save()
    }, 500)
  }

  private save(): void {
    this.writing = this.writing
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true })
        await writeFile(`${this.file}.tmp`, JSON.stringify(this.entries), { encoding: 'utf8', mode: 0o600 })
        await rename(`${this.file}.tmp`, this.file)
      })
      .catch((error: unknown) => console.warn('[VELO] History could not be saved:', error))
  }
}
