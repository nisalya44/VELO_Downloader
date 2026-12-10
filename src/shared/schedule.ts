/**
 * Download schedule contracts and the pure time maths behind them.
 * Everything here uses the computer's local time, because that is what a person means by "10 pm".
 */

/** A daily window in which downloads may run. Times are local, 24-hour "HH:MM". */
export interface ScheduleWindowConfig {
  enabled: boolean
  startTime: string
  endTime: string
}

export interface ScheduleState {
  config: ScheduleWindowConfig
  /** True when downloads may start right now. Always true while the window is switched off. */
  windowOpen: boolean
  /** When the window next opens or closes (epoch ms). Null while the window is switched off. */
  nextChangeAt: number | null
  /** Downloads waiting for their own start time: download id -> epoch ms. */
  startAtById: Record<string, number>
  /** Downloads that the window paused when it closed. They continue when it opens again. */
  pausedByWindow: string[]
}

/** Restricted schedule surface exposed to the trusted VELO renderer. */
export interface ScheduleApi {
  get(): Promise<ScheduleState>
  setWindow(config: ScheduleWindowConfig): Promise<ScheduleState>
  /** Pause a download and start it again at this time. Pass null to remove its start time. */
  setStart(downloadId: string, startAt: number | null): Promise<ScheduleState>
  onChanged(listener: (state: ScheduleState) => void): () => void
}

export const DEFAULT_SCHEDULE_WINDOW: ScheduleWindowConfig = {
  enabled: false,
  startTime: '22:00',
  endTime: '06:00'
}

/** A start time further away than this is almost certainly a typing mistake. */
export const MAX_SCHEDULE_AHEAD_MS = 366 * 24 * 60 * 60 * 1000
/** A start time this close to "now" counts as now, so a click is never rejected for being a moment late. */
export const SCHEDULE_PAST_TOLERANCE_MS = 60 * 1000

const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

/** "22:30" -> minutes after midnight (1350). Null for anything that is not a valid 24-hour time. */
export function parseClock(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = CLOCK_PATTERN.exec(value)
  if (match === null) return null
  return Number(match[1]) * 60 + Number(match[2])
}

/** The reverse of parseClock. */
export function formatClock(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440
  const hours = Math.floor(wrapped / 60)
  return `${String(hours).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`
}

/** Why a window cannot be used, or null when it is fine. */
export function validateWindow(config: ScheduleWindowConfig): string | null {
  const start = parseClock(config.startTime)
  const end = parseClock(config.endTime)
  if (start === null || end === null) return 'Enter the times as hours and minutes.'
  if (start === end) return 'The start and end time must be different.'
  return null
}

/**
 * Is this minute of the day inside the window? The start is included and the end is not, so a
 * 22:00-06:00 window is open at 22:00 and already closed at 06:00. A window whose end is earlier than
 * its start runs overnight.
 */
export function isMinuteInsideWindow(minuteOfDay: number, start: number, end: number): boolean {
  if (start === end) return true
  if (start < end) return minuteOfDay >= start && minuteOfDay < end
  return minuteOfDay >= start || minuteOfDay < end
}

/** May downloads run at this moment? Always yes while the window is switched off (or invalid). */
export function isWindowOpen(config: ScheduleWindowConfig, now: Date): boolean {
  if (!config.enabled) return true
  const start = parseClock(config.startTime)
  const end = parseClock(config.endTime)
  if (start === null || end === null || start === end) return true
  return isMinuteInsideWindow(now.getHours() * 60 + now.getMinutes(), start, end)
}

function atClock(base: Date, dayOffset: number, minutes: number): number {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + dayOffset,
    Math.floor(minutes / 60),
    minutes % 60,
    0,
    0
  ).getTime()
}

/** The next moment (after `now`) the window opens or closes. Null when the window is off or invalid. */
export function nextWindowChange(config: ScheduleWindowConfig, now: Date): number | null {
  if (!config.enabled) return null
  const start = parseClock(config.startTime)
  const end = parseClock(config.endTime)
  if (start === null || end === null || start === end) return null

  const candidates: number[] = []
  for (const dayOffset of [0, 1]) {
    candidates.push(atClock(now, dayOffset, start), atClock(now, dayOffset, end))
  }
  const upcoming = candidates.filter((time) => time > now.getTime())
  return upcoming.length === 0 ? null : Math.min(...upcoming)
}

/** Value for an <input type="datetime-local">, in local time: "2026-12-11T22:30". */
export function toLocalInputValue(epochMs: number): string {
  const date = new Date(epochMs)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

/** The reverse of toLocalInputValue. Null for an empty or invalid value. */
export function fromLocalInputValue(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (match === null) return null
  const [, year, month, day, hour, minute] = match.map(Number) as [number, number, number, number, number, number]
  const date = new Date(year, month - 1, day, hour, minute, 0, 0)
  // new Date rolls 31 February over into March; reject that instead of quietly picking another day.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  const time = date.getTime()
  return Number.isFinite(time) ? time : null
}

/** Why a one-off start time cannot be used, or null when it is fine. */
export function validateStartAt(startAt: number, now: number): string | null {
  if (!Number.isSafeInteger(startAt) || startAt <= 0) return 'Pick a valid start time.'
  if (startAt < now - SCHEDULE_PAST_TOLERANCE_MS) return 'That time has already passed. Pick a time in the future.'
  if (startAt > now + MAX_SCHEDULE_AHEAD_MS) return 'Pick a start time within the next year.'
  return null
}
