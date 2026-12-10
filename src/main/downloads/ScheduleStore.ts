import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DEFAULT_SCHEDULE_WINDOW, parseClock, type ScheduleWindowConfig } from '../../shared/schedule.ts'

/** What the schedule remembers between runs of VELO. */
export interface PersistedSchedule {
  config: ScheduleWindowConfig
  /** Downloads the window paused when it closed. */
  pausedByWindow: string[]
  /** Downloads waiting for their own start time (epoch ms). */
  startAtById: Record<string, number>
}

export interface ScheduleStore {
  load(): Promise<PersistedSchedule>
  save(value: PersistedSchedule): Promise<void>
}

const MAX_ENTRIES = 2000
const MAX_ID_LENGTH = 128

export function emptySchedule(): PersistedSchedule {
  return { config: { ...DEFAULT_SCHEDULE_WINDOW }, pausedByWindow: [], startAtById: {} }
}

/** Reads a stored schedule defensively. Anything unexpected falls back to a safe default, never a crash. */
export function parsePersistedSchedule(value: unknown): PersistedSchedule {
  const result = emptySchedule()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return result
  const record = value as Record<string, unknown>

  const config = record.config
  if (typeof config === 'object' && config !== null && !Array.isArray(config)) {
    const { enabled, startTime, endTime } = config as Record<string, unknown>
    const start = parseClock(startTime)
    const end = parseClock(endTime)
    if (start !== null && end !== null && start !== end) {
      result.config = { enabled: enabled === true, startTime: startTime as string, endTime: endTime as string }
    }
  }

  if (Array.isArray(record.pausedByWindow)) {
    for (const id of record.pausedByWindow.slice(0, MAX_ENTRIES)) {
      if (typeof id === 'string' && id !== '' && id.length <= MAX_ID_LENGTH && !result.pausedByWindow.includes(id)) {
        result.pausedByWindow.push(id)
      }
    }
  }

  const starts = record.startAtById
  if (typeof starts === 'object' && starts !== null && !Array.isArray(starts)) {
    for (const [id, time] of Object.entries(starts).slice(0, MAX_ENTRIES)) {
      if (id !== '' && id.length <= MAX_ID_LENGTH && typeof time === 'number' && Number.isSafeInteger(time) && time > 0) {
        result.startAtById[id] = time
      }
    }
  }
  return result
}

/** Keeps the schedule in one small JSON file. Saves are queued and written atomically. */
export class JsonScheduleStore implements ScheduleStore {
  private readonly path: string
  private writeChain: Promise<void> = Promise.resolve()

  constructor(path: string) {
    this.path = path
  }

  async load(): Promise<PersistedSchedule> {
    try {
      return parsePersistedSchedule(JSON.parse(await readFile(this.path, 'utf8')))
    } catch {
      // No file yet, or it cannot be read: start with the default (schedule off).
      return emptySchedule()
    }
  }

  save(value: PersistedSchedule): Promise<void> {
    const snapshot = JSON.stringify(value)
    const next = this.writeChain.then(async () => {
      await mkdir(dirname(this.path), { recursive: true })
      const temporary = `${this.path}.tmp`
      await writeFile(temporary, snapshot, 'utf8')
      await rename(temporary, this.path)
    })
    // One failed write must not block the ones after it.
    this.writeChain = next.catch(() => undefined)
    return next
  }
}
