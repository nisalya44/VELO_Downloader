import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeWhen } from '../src/renderer/src/lib/scheduleFormat.ts'

const at = (year: number, month: number, day: number, hours: number, minutes = 0): number =>
  new Date(year, month - 1, day, hours, minutes, 0, 0).getTime()

test('describeWhen speaks in today, tomorrow and dates', () => {
  const now = at(2026, 12, 11, 12, 0)
  assert.equal(describeWhen(at(2026, 12, 11, 22, 30), now), 'today 22:30')
  assert.equal(describeWhen(at(2026, 12, 11, 7, 5), now), 'today 07:05')
  assert.equal(describeWhen(at(2026, 12, 12, 6, 0), now), 'tomorrow 06:00')
  assert.equal(describeWhen(at(2026, 12, 14, 6, 0), now), 'Mon 14 Dec, 06:00')
  assert.equal(describeWhen(at(2027, 1, 3, 23, 59), now), 'Sun 3 Jan 2027, 23:59', 'another year names the year')
})

test('describeWhen treats just after midnight as the next day, not today', () => {
  const lateEvening = at(2026, 12, 11, 23, 30)
  assert.equal(describeWhen(at(2026, 12, 12, 0, 15), lateEvening), 'tomorrow 00:15')
})
