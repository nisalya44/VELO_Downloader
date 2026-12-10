/** Display helpers for the download schedule. Pure functions so they can be unit-tested directly. */

function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/**
 * A moment in plain words, relative to now: "today 22:30", "tomorrow 06:00", "Mon 14 Dec, 06:00".
 * Uses the computer's local time and a 24-hour clock, the same as the time pickers.
 */
export function describeWhen(epochMs: number, nowMs: number): string {
  const date = new Date(epochMs)
  const dayDifference = Math.round((startOfDay(date) - startOfDay(new Date(nowMs))) / 86_400_000)
  if (dayDifference === 0) return `today ${clock(date)}`
  if (dayDifference === 1) return `tomorrow ${clock(date)}`
  const year = date.getFullYear() === new Date(nowMs).getFullYear() ? '' : ` ${date.getFullYear()}`
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}${year}, ${clock(date)}`
}
