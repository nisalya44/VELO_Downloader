import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DownloadManager } from '../src/main/downloads/DownloadManager.ts'
import { DownloadScheduler } from '../src/main/downloads/DownloadScheduler.ts'
import { emptySchedule, type PersistedSchedule, type ScheduleStore } from '../src/main/downloads/ScheduleStore.ts'
import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import type { DownloadRepository } from '../src/main/downloads/DownloadRepository.ts'

function makeRecord(id: string, overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  return {
    id,
    sourceUrl: `https://cdn.example.test/${id}.mp4`,
    fileName: `${id}.mp4`,
    filePath: null,
    partialPath: null,
    thumbnailUrl: null,
    resolution: null,
    container: 'mp4',
    totalBytes: 100,
    receivedBytes: 0,
    etag: null,
    lastModified: null,
    acceptRanges: null,
    status: 'queued',
    errorMessage: null,
    createdAt: 1000,
    updatedAt: 1000,
    completedAt: null,
    ...overrides
  }
}

class MemoryRepository implements DownloadRepository {
  readonly rows = new Map<string, DownloadRecord>()
  constructor(initial: DownloadRecord[] = []) {
    for (const record of initial) this.rows.set(record.id, { ...record })
  }
  async list(): Promise<DownloadRecord[]> {
    return [...this.rows.values()].map((record) => ({ ...record }))
  }
  async get(id: string): Promise<DownloadRecord | null> {
    const record = this.rows.get(id)
    return record ? { ...record } : null
  }
  async upsert(record: DownloadRecord): Promise<void> {
    this.rows.set(record.id, { ...record })
  }
  async remove(id: string): Promise<void> {
    this.rows.delete(id)
  }
  async close(): Promise<void> {}
}

class MemoryScheduleStore implements ScheduleStore {
  saved: PersistedSchedule
  constructor(initial: PersistedSchedule = emptySchedule()) {
    this.saved = initial
  }
  async load(): Promise<PersistedSchedule> {
    return JSON.parse(JSON.stringify(this.saved)) as PersistedSchedule
  }
  async save(value: PersistedSchedule): Promise<void> {
    this.saved = JSON.parse(JSON.stringify(value)) as PersistedSchedule
  }
}

/** A local-time moment on 11 December 2026 (a Friday), so the tests do not depend on today's date. */
function at(clock: string, day = 11): number {
  const [hours, minutes] = clock.split(':').map(Number) as [number, number]
  return new Date(2026, 11, day, hours, minutes, 0, 0).getTime()
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for state.')
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
}

interface Rig {
  manager: DownloadManager
  scheduler: DownloadScheduler
  store: MemoryScheduleStore
  repository: MemoryRepository
  started: string[]
  clock: { now: number }
  finish: () => Promise<void>
}

/** A real manager whose downloads run until they are paused, plus a scheduler on a clock the test moves. */
async function rig(options: {
  config?: PersistedSchedule['config']
  records?: DownloadRecord[]
  saved?: Partial<PersistedSchedule>
  startAtMs?: number
} = {}): Promise<Rig> {
  const repository = new MemoryRepository(options.records ?? [])
  const started: string[] = []
  const manager = new DownloadManager(repository, async (record, context) => {
    started.push(record.id)
    await new Promise<void>((resolve) => context.signal.addEventListener('abort', () => resolve(), { once: true }))
    throw new Error('stopped')
  })
  const clock = { now: options.startAtMs ?? at('12:00') }
  const store = new MemoryScheduleStore({
    ...emptySchedule(),
    ...(options.config === undefined ? {} : { config: options.config }),
    ...options.saved
  })
  const scheduler = new DownloadScheduler(manager, store, {
    now: () => clock.now,
    tickMs: 3_600_000,
    log: () => undefined
  })
  // The same order the app uses: load, set the gate, initialize the manager, then start watching.
  await scheduler.load()
  manager.setStartGate(() => scheduler.canStart())
  await manager.initialize()
  await scheduler.start()
  return {
    manager,
    scheduler,
    store,
    repository,
    started,
    clock,
    finish: async () => {
      scheduler.dispose()
      await manager.shutdown()
    }
  }
}

const NIGHT = { enabled: true, startTime: '22:00', endTime: '06:00' }
const WORKDAY = { enabled: true, startTime: '09:00', endTime: '17:00' }

test('a download that starts inside the window keeps running until the window ends, then pauses', async () => {
  const r = await rig({ config: WORKDAY, startAtMs: at('10:00') })
  await r.manager.add(makeRecord('a'))
  await waitFor(() => r.manager.get('a')?.status === 'downloading')

  r.clock.now = at('16:59')
  await r.scheduler.tick()
  assert.equal(r.manager.get('a')?.status, 'downloading', 'still inside the window one minute before the end')

  r.clock.now = at('17:00')
  await r.scheduler.tick()
  assert.equal(r.manager.get('a')?.status, 'paused', 'paused automatically at the end time')
  assert.deepEqual(r.scheduler.getState().pausedByWindow, ['a'])
  assert.equal(r.scheduler.getState().windowOpen, false)
  await r.finish()
})

test('everything the window paused continues when it opens again', async () => {
  const r = await rig({ config: WORKDAY, startAtMs: at('10:00') })
  await r.manager.add(makeRecord('a'))
  await r.manager.add(makeRecord('b'))
  await waitFor(() => r.started.length === 2)

  r.clock.now = at('17:00')
  await r.scheduler.tick()
  assert.equal(r.manager.get('a')?.status, 'paused')
  assert.equal(r.manager.get('b')?.status, 'paused')

  r.clock.now = at('09:00', 12)
  await r.scheduler.tick()
  await waitFor(() => r.manager.get('a')?.status === 'downloading' && r.manager.get('b')?.status === 'downloading')
  assert.deepEqual(r.scheduler.getState().pausedByWindow, [])
  await r.finish()
})

test('a download the person paused themselves is not resumed by the window', async () => {
  const r = await rig({ config: WORKDAY, startAtMs: at('10:00') })
  await r.manager.add(makeRecord('mine'))
  await r.manager.add(makeRecord('other'))
  await waitFor(() => r.started.length === 2)
  await r.manager.pause('mine')

  r.clock.now = at('17:00')
  await r.scheduler.tick()
  assert.deepEqual(r.scheduler.getState().pausedByWindow, ['other'])

  r.clock.now = at('09:00', 12)
  await r.scheduler.tick()
  await waitFor(() => r.manager.get('other')?.status === 'downloading')
  assert.equal(r.manager.get('mine')?.status, 'paused', 'stays paused')
  await r.finish()
})

test('downloads added outside the window wait, then start when it opens', async () => {
  const r = await rig({ config: WORKDAY, startAtMs: at('20:00') })
  await r.manager.add(makeRecord('late'))
  assert.equal(r.manager.get('late')?.status, 'queued')
  assert.deepEqual(r.started, [], 'nothing started outside the window')

  r.clock.now = at('09:00', 12)
  await r.scheduler.tick()
  await waitFor(() => r.manager.get('late')?.status === 'downloading')
  await r.finish()
})

test('an overnight window (22:00-06:00) is open at midnight and closed at noon', async () => {
  const r = await rig({ config: NIGHT, startAtMs: at('23:30') })
  assert.equal(r.scheduler.getState().windowOpen, true)
  r.clock.now = at('00:30', 12)
  assert.equal(r.scheduler.canStart(), true)
  r.clock.now = at('06:00', 12)
  assert.equal(r.scheduler.canStart(), false)
  r.clock.now = at('21:59', 12)
  assert.equal(r.scheduler.canStart(), false)
  r.clock.now = at('22:00', 12)
  assert.equal(r.scheduler.canStart(), true)
  await r.finish()
})

test('a download recovered at startup does not begin outside the window', async () => {
  // It was running when VELO closed, so it comes back as "queued". The window is closed now.
  const r = await rig({
    config: WORKDAY,
    startAtMs: at('20:00'),
    records: [makeRecord('recovered', { status: 'downloading' })]
  })
  assert.equal(r.manager.get('recovered')?.status, 'queued')
  assert.deepEqual(r.started, [])
  r.clock.now = at('09:00', 12)
  await r.scheduler.tick()
  await waitFor(() => r.started.includes('recovered'))
  await r.finish()
})

test('downloads the window paused before VELO closed continue once it is open at the next start', async () => {
  const r = await rig({
    config: WORKDAY,
    startAtMs: at('09:30'),
    records: [makeRecord('overnight', { status: 'paused' })],
    saved: { pausedByWindow: ['overnight'] }
  })
  await waitFor(() => r.manager.get('overnight')?.status === 'downloading')
  await r.finish()
})

test('switching the window off lets everything run again', async () => {
  const r = await rig({ config: WORKDAY, startAtMs: at('10:00') })
  await r.manager.add(makeRecord('a'))
  await waitFor(() => r.manager.get('a')?.status === 'downloading')
  r.clock.now = at('18:00')
  await r.scheduler.tick()
  assert.equal(r.manager.get('a')?.status, 'paused')

  await r.scheduler.setWindow({ ...WORKDAY, enabled: false })
  await waitFor(() => r.manager.get('a')?.status === 'downloading')
  assert.equal(r.scheduler.getState().nextChangeAt, null)
  await r.finish()
})

test('turning the window on while it is closed pauses running downloads straight away', async () => {
  const r = await rig({ startAtMs: at('14:00') })
  await r.manager.add(makeRecord('a'))
  await waitFor(() => r.manager.get('a')?.status === 'downloading')
  await r.scheduler.setWindow(NIGHT)
  assert.equal(r.manager.get('a')?.status, 'paused')
  assert.equal(r.store.saved.config.enabled, true, 'saved to disk')
  await r.finish()
})

test('a download added with a start time never starts early and runs at that time', async () => {
  const r = await rig()
  const item = await r.manager.add(makeRecord('later'), { startPaused: true })
  await r.scheduler.adopt(item.id, at('13:00'))
  assert.equal(r.manager.get('later')?.status, 'paused')
  assert.deepEqual(r.started, [], 'it never started, not even for a moment')

  r.clock.now = at('12:59')
  await r.scheduler.tick()
  assert.equal(r.manager.get('later')?.status, 'paused')

  r.clock.now = at('13:00')
  await r.scheduler.tick()
  await waitFor(() => r.manager.get('later')?.status === 'downloading')
  assert.deepEqual(r.scheduler.getState().startAtById, {})
  await r.finish()
})

test('a running download can be given a start time: it pauses now and continues later', async () => {
  const r = await rig()
  await r.manager.add(makeRecord('a'))
  await waitFor(() => r.manager.get('a')?.status === 'downloading')

  await r.scheduler.setStart('a', at('23:00'))
  assert.equal(r.manager.get('a')?.status, 'paused')
  assert.equal(r.scheduler.getState().startAtById.a, at('23:00'))

  r.clock.now = at('23:00')
  await r.scheduler.tick()
  await waitFor(() => r.manager.get('a')?.status === 'downloading')
  await r.finish()
})

test('a start time that arrives while the window is closed waits for the window', async () => {
  const r = await rig({ config: WORKDAY, startAtMs: at('10:00') })
  await r.manager.add(makeRecord('a'))
  await waitFor(() => r.manager.get('a')?.status === 'downloading')
  await r.scheduler.setStart('a', at('18:00'))

  r.clock.now = at('18:00')
  await r.scheduler.tick()
  assert.equal(r.manager.get('a')?.status, 'queued', 'its time came, but the window is closed')

  r.clock.now = at('09:00', 12)
  await r.scheduler.tick()
  await waitFor(() => r.manager.get('a')?.status === 'downloading')
  await r.finish()
})

test('starting a scheduled download by hand removes its start time', async () => {
  const r = await rig()
  const item = await r.manager.add(makeRecord('later'), { startPaused: true })
  await r.scheduler.adopt(item.id, at('13:00'))
  await r.manager.resume('later')
  await waitFor(() => r.manager.get('later')?.status === 'downloading')
  assert.deepEqual(r.scheduler.getState().startAtById, {})
  await r.finish()
})

test('removing a start time leaves the download paused', async () => {
  const r = await rig()
  const item = await r.manager.add(makeRecord('later'), { startPaused: true })
  await r.scheduler.adopt(item.id, at('13:00'))
  await r.scheduler.setStart('later', null)
  r.clock.now = at('14:00')
  await r.scheduler.tick()
  assert.equal(r.manager.get('later')?.status, 'paused')
  assert.deepEqual(r.started, [])
  await r.finish()
})

test('a cancelled or removed download loses its start time', async () => {
  const r = await rig()
  const item = await r.manager.add(makeRecord('later'), { startPaused: true })
  await r.scheduler.adopt(item.id, at('13:00'))
  await r.manager.cancel('later')
  await waitFor(() => r.scheduler.getState().startAtById.later === undefined)
  await r.finish()
})

test('start times that cannot be used are refused with a readable reason', async () => {
  const r = await rig()
  await r.manager.add(makeRecord('a'))
  await waitFor(() => r.manager.get('a')?.status === 'downloading')
  await assert.rejects(r.scheduler.setStart('a', at('11:00')), /already passed/)
  await assert.rejects(r.scheduler.setStart('a', at('12:00', 11) + 400 * 24 * 3600 * 1000), /within the next year/)
  await assert.rejects(r.scheduler.setStart('missing', at('13:00')), /not found/)
  assert.equal(r.manager.get('a')?.status, 'downloading', 'a refused request changes nothing')
  await assert.rejects(r.scheduler.setWindow({ enabled: true, startTime: '08:00', endTime: '08:00' }), /different/)
  await assert.rejects(r.scheduler.setWindow({ enabled: true, startTime: '8am', endTime: '09:00' }), /hours and minutes/)
  await r.finish()
})

test('a finished download cannot be scheduled', async () => {
  const r = await rig({ records: [makeRecord('done', { status: 'completed', filePath: 'C:/x/done.mp4', completedAt: 5 })] })
  await assert.rejects(r.scheduler.setStart('done', at('13:00')), /Only a waiting, running or paused/)
  await r.finish()
})

test('the schedule survives a restart', async () => {
  const first = await rig({ config: WORKDAY, startAtMs: at('10:00') })
  const item = await first.manager.add(makeRecord('later'), { startPaused: true })
  await first.scheduler.adopt(item.id, at('13:00'))
  const saved = first.store.saved
  await first.finish()

  const second = await rig({
    config: saved.config,
    startAtMs: at('10:30'),
    records: [makeRecord('later', { status: 'paused' })],
    saved: { startAtById: saved.startAtById, pausedByWindow: saved.pausedByWindow }
  })
  assert.equal(second.scheduler.getState().config.enabled, true)
  assert.equal(second.scheduler.getState().startAtById.later, at('13:00'))
  await second.finish()
})

test('a start time that passed while VELO was closed starts the download at launch', async () => {
  const r = await rig({
    startAtMs: at('15:00'),
    records: [makeRecord('missed', { status: 'paused' })],
    saved: { startAtById: { missed: at('13:00') } }
  })
  await waitFor(() => r.manager.get('missed')?.status === 'downloading')
  await r.finish()
})

test('listeners hear about window changes and the state says when the next change is', async () => {
  const r = await rig({ config: WORKDAY, startAtMs: at('10:00') })
  const seen: boolean[] = []
  r.scheduler.subscribe((state) => seen.push(state.windowOpen))
  assert.equal(r.scheduler.getState().nextChangeAt, at('17:00'))
  r.clock.now = at('17:00')
  await r.scheduler.tick()
  r.clock.now = at('09:00', 12)
  await r.scheduler.tick()
  assert.deepEqual(seen, [false, true])
  await r.finish()
})
