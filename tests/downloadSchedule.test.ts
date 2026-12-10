import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fromLocalInputValue,
  formatClock,
  isMinuteInsideWindow,
  isWindowOpen,
  nextWindowChange,
  parseClock,
  toLocalInputValue,
  validateStartAt,
  validateWindow
} from '../src/shared/schedule.ts'
import { extractorAddRequestSchema, scheduleStartSchema, scheduleWindowSchema } from '../src/shared/schemas.ts'
import { JsonScheduleStore, parsePersistedSchedule } from '../src/main/downloads/ScheduleStore.ts'

const local = (day: number, hours: number, minutes = 0): Date => new Date(2026, 11, day, hours, minutes, 0, 0)

test('parseClock accepts only valid 24-hour times', () => {
  assert.equal(parseClock('00:00'), 0)
  assert.equal(parseClock('22:30'), 1350)
  assert.equal(parseClock('23:59'), 1439)
  for (const bad of ['24:00', '9:00', '12:60', '12-30', '', 'noon', 1230, null, undefined]) {
    assert.equal(parseClock(bad), null, String(bad))
  }
  assert.equal(formatClock(1350), '22:30')
  assert.equal(formatClock(-60), '23:00')
})

test('a same-day window includes its start and excludes its end', () => {
  const start = parseClock('09:00')!
  const end = parseClock('17:00')!
  assert.equal(isMinuteInsideWindow(start - 1, start, end), false)
  assert.equal(isMinuteInsideWindow(start, start, end), true)
  assert.equal(isMinuteInsideWindow(end - 1, start, end), true)
  assert.equal(isMinuteInsideWindow(end, start, end), false)
})

test('an overnight window wraps past midnight', () => {
  const start = parseClock('22:00')!
  const end = parseClock('06:00')!
  assert.equal(isMinuteInsideWindow(parseClock('21:59')!, start, end), false)
  assert.equal(isMinuteInsideWindow(parseClock('22:00')!, start, end), true)
  assert.equal(isMinuteInsideWindow(parseClock('00:00')!, start, end), true)
  assert.equal(isMinuteInsideWindow(parseClock('05:59')!, start, end), true)
  assert.equal(isMinuteInsideWindow(parseClock('06:00')!, start, end), false)
  assert.equal(isMinuteInsideWindow(parseClock('12:00')!, start, end), false)
})

test('a window that is switched off, or invalid, never blocks downloads', () => {
  assert.equal(isWindowOpen({ enabled: false, startTime: '09:00', endTime: '10:00' }, local(11, 3)), true)
  assert.equal(isWindowOpen({ enabled: true, startTime: 'x', endTime: '10:00' }, local(11, 3)), true)
  assert.equal(isWindowOpen({ enabled: true, startTime: '09:00', endTime: '09:00' }, local(11, 3)), true)
  assert.equal(isWindowOpen({ enabled: true, startTime: '09:00', endTime: '10:00' }, local(11, 3)), false)
})

test('nextWindowChange finds the next opening or closing, across midnight', () => {
  const night = { enabled: true, startTime: '22:00', endTime: '06:00' }
  assert.equal(nextWindowChange(night, local(11, 12)), local(11, 22).getTime(), 'noon: opens at 22:00')
  assert.equal(nextWindowChange(night, local(11, 23)), local(12, 6).getTime(), 'late evening: closes at 06:00 tomorrow')
  assert.equal(nextWindowChange(night, local(12, 2)), local(12, 6).getTime(), 'after midnight: closes at 06:00')
  assert.equal(nextWindowChange(night, local(11, 22)), local(12, 6).getTime(), 'exactly at the start: the next change is the end')
  assert.equal(nextWindowChange({ ...night, enabled: false }, local(11, 12)), null)
})

test('validateWindow explains what is wrong', () => {
  assert.equal(validateWindow({ enabled: true, startTime: '22:00', endTime: '06:00' }), null)
  assert.match(validateWindow({ enabled: true, startTime: '08:00', endTime: '08:00' }) ?? '', /different/)
  assert.match(validateWindow({ enabled: true, startTime: '8:00', endTime: '09:00' }) ?? '', /hours and minutes/)
})

test('local date-time input values round-trip and reject impossible dates', () => {
  const moment = local(11, 22, 30).getTime()
  assert.equal(toLocalInputValue(moment), '2026-12-11T22:30')
  assert.equal(fromLocalInputValue('2026-12-11T22:30'), moment)
  assert.equal(fromLocalInputValue(''), null)
  assert.equal(fromLocalInputValue('2026-02-31T10:00'), null, '31 February does not exist')
  assert.equal(fromLocalInputValue('tomorrow'), null)
})

test('validateStartAt allows now, the future and nothing silly', () => {
  const now = local(11, 12).getTime()
  assert.equal(validateStartAt(now + 60_000, now), null)
  assert.equal(validateStartAt(now - 10_000, now), null, 'a few seconds late still counts as now')
  assert.match(validateStartAt(now - 3_600_000, now) ?? '', /already passed/)
  assert.match(validateStartAt(now + 400 * 24 * 3_600_000, now) ?? '', /within the next year/)
  assert.match(validateStartAt(Number.NaN, now) ?? '', /valid/)
})

test('the IPC schemas accept good payloads and refuse bad ones', () => {
  assert.ok(scheduleWindowSchema.safeParse({ enabled: true, startTime: '22:00', endTime: '06:00' }).success)
  assert.ok(!scheduleWindowSchema.safeParse({ enabled: true, startTime: '22:00', endTime: '22:00' }).success)
  assert.ok(!scheduleWindowSchema.safeParse({ enabled: true, startTime: '25:00', endTime: '06:00' }).success)
  assert.ok(!scheduleWindowSchema.safeParse({ enabled: true, startTime: '22:00', endTime: '06:00', extra: 1 }).success)
  assert.ok(scheduleStartSchema.safeParse({ id: 'abc', startAt: 1_800_000_000_000 }).success)
  assert.ok(scheduleStartSchema.safeParse({ id: 'abc', startAt: null }).success)
  assert.ok(!scheduleStartSchema.safeParse({ id: '', startAt: 5 }).success)
  assert.ok(!scheduleStartSchema.safeParse({ id: 'abc', startAt: -5 }).success)
  assert.ok(extractorAddRequestSchema.safeParse({ probeId: 'p1', optionId: 'v-1', startAt: 1_800_000_000_000 }).success)
  assert.ok(!extractorAddRequestSchema.safeParse({ probeId: 'p1', optionId: 'v-1', startAt: 'soon' }).success)
})

test('a damaged or hand-edited schedule file falls back to safe defaults', () => {
  const fallback = parsePersistedSchedule(null)
  assert.equal(fallback.config.enabled, false)
  assert.deepEqual(parsePersistedSchedule('garbage'), fallback)
  const messy = parsePersistedSchedule({
    config: { enabled: true, startTime: '07:00', endTime: '07:00' },
    pausedByWindow: ['ok', 5, '', 'ok'],
    startAtById: { good: 1_800_000_000_000, bad: 'soon', neg: -1, '': 5 }
  })
  assert.equal(messy.config.enabled, false, 'an unusable window is not trusted')
  assert.deepEqual(messy.pausedByWindow, ['ok'])
  assert.deepEqual(messy.startAtById, { good: 1_800_000_000_000 })
  const good = parsePersistedSchedule({ config: { enabled: true, startTime: '01:00', endTime: '05:30' } })
  assert.deepEqual(good.config, { enabled: true, startTime: '01:00', endTime: '05:30' })
})

test('the schedule file is written atomically and read back', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velo-schedule-'))
  try {
    const path = join(directory, 'nested', 'schedule.json')
    const store = new JsonScheduleStore(path)
    assert.equal((await store.load()).config.enabled, false, 'no file yet: defaults')
    const value = {
      config: { enabled: true, startTime: '23:00', endTime: '05:00' },
      pausedByWindow: ['a'],
      startAtById: { b: 1_800_000_000_000 }
    }
    await Promise.all([store.save({ ...value, pausedByWindow: ['stale'] }), store.save(value)])
    assert.deepEqual(await store.load(), value, 'the last save wins')
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), value)
    await writeFile(path, '{ not json', 'utf8')
    assert.equal((await store.load()).config.enabled, false, 'a corrupt file does not crash startup')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

// The preload bridge copies requests field by field. A field it forgets is silently dropped, which is how
// "Merge thumbnail" once ignored being unticked. Guard the new fields the same way.
test('the preload bridge forwards the start time and exposes the schedule channels', () => {
  const source = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('addFromProbe')
  const block = source.slice(start, source.indexOf('})', start))
  assert.match(block, /startAt: input\.startAt/, 'startAt is forwarded to the main process')
  for (const channel of ['scheduleGet', 'scheduleSetWindow', 'scheduleSetStart', 'scheduleChanged']) {
    assert.match(source, new RegExp(`IpcChannels\\.${channel}`), `${channel} is bridged`)
  }
  for (const field of ['enabled', 'startTime', 'endTime']) {
    assert.match(source, new RegExp(`${field}: config\\.${field}`), `${field} is forwarded`)
  }
})
