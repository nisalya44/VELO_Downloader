import type { DownloadItemView } from '@shared/downloads'
import {
  isWindowOpen,
  nextWindowChange,
  validateStartAt,
  validateWindow,
  type ScheduleState,
  type ScheduleWindowConfig
} from '../../shared/schedule.ts'
import { emptySchedule, type ScheduleStore } from './ScheduleStore.ts'

/** The part of DownloadManager the scheduler needs. */
export interface SchedulerManager {
  list(): DownloadItemView[]
  get(id: string): DownloadItemView | null
  pause(id: string): Promise<void>
  resume(id: string): Promise<void>
  subscribe(listener: (items: DownloadItemView[]) => void): () => void
  kick(): void
}

export interface DownloadSchedulerOptions {
  /** Injectable clock (epoch ms) for tests. */
  now?: () => number
  /** How often the clock is checked. A second keeps the end time accurate, even after the computer sleeps. */
  tickMs?: number
  log?: (message: string) => void
}

export type ScheduleListener = (state: ScheduleState) => void

/**
 * Decides when downloads may run.
 *
 * Two independent features:
 *  - The daily window (for example 22:00-06:00). When it closes, running downloads are paused and
 *    queued ones wait; when it opens again, exactly the downloads the window paused continue.
 *    Downloads a person paused themselves are never resumed by the window.
 *  - A start time for one download. It is held as "paused" and continues at that moment.
 *
 * The clock is re-read every tick instead of relying on one long timer, so sleep, hibernation and clock
 * changes cannot make the window open or close late.
 */
export class DownloadScheduler {
  private readonly manager: SchedulerManager
  private readonly store: ScheduleStore
  private readonly now: () => number
  private readonly tickMs: number
  private readonly log: (message: string) => void

  private config: ScheduleWindowConfig = emptySchedule().config
  private readonly pausedByWindow = new Set<string>()
  private readonly startAtById = new Map<string, number>()
  private readonly listeners = new Set<ScheduleListener>()

  /** Whether the window was open at the last tick. Null before the first tick. */
  private lastOpen: boolean | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private unsubscribe: (() => void) | null = null
  private tickPromise: Promise<void> | null = null
  private tickAgain = false
  private lastBroadcast = ''
  private disposed = false

  constructor(manager: SchedulerManager, store: ScheduleStore, options: DownloadSchedulerOptions = {}) {
    this.manager = manager
    this.store = store
    this.now = options.now ?? Date.now
    this.tickMs = options.tickMs ?? 1000
    this.log = options.log ?? ((message) => console.log(`[velo-schedule] ${message}`))
  }

  /**
   * Read the saved schedule. Call this BEFORE the download manager initializes, so that a download
   * recovered at startup cannot begin outside the window.
   */
  async load(): Promise<void> {
    const saved = await this.store.load()
    this.config = saved.config
    this.pausedByWindow.clear()
    for (const id of saved.pausedByWindow) this.pausedByWindow.add(id)
    this.startAtById.clear()
    for (const [id, time] of Object.entries(saved.startAtById)) this.startAtById.set(id, time)
  }

  /** The start gate for the download manager: may a queued download begin right now? */
  canStart(): boolean {
    return isWindowOpen(this.config, new Date(this.now()))
  }

  /** Begin watching the clock. Call after the download manager has initialized. */
  async start(): Promise<void> {
    if (this.disposed || this.timer !== null) return
    this.unsubscribe = this.manager.subscribe((items) => this.onItemsChanged(items))
    this.prune(this.manager.list())
    this.timer = setInterval(() => void this.tick(), this.tickMs)
    await this.tick()
  }

  dispose(): void {
    this.disposed = true
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    this.unsubscribe?.()
    this.unsubscribe = null
    this.listeners.clear()
  }

  subscribe(listener: ScheduleListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState(): ScheduleState {
    const now = new Date(this.now())
    return {
      config: { ...this.config },
      windowOpen: isWindowOpen(this.config, now),
      nextChangeAt: nextWindowChange(this.config, now),
      startAtById: Object.fromEntries(this.startAtById),
      pausedByWindow: [...this.pausedByWindow]
    }
  }

  /** Switch the daily window on or off, or change its times. Takes effect immediately. */
  async setWindow(config: ScheduleWindowConfig): Promise<ScheduleState> {
    const problem = validateWindow(config)
    if (problem !== null) throw new Error(problem)
    this.config = { enabled: config.enabled === true, startTime: config.startTime, endTime: config.endTime }
    await this.save()
    await this.tick()
    return this.getState()
  }

  /** Throws a readable error when this start time cannot be used. */
  assertValidStart(startAt: number): void {
    const problem = validateStartAt(startAt, this.now())
    if (problem !== null) throw new Error(problem)
  }

  /**
   * Give one download its own start time. A waiting or running download is paused first.
   * Pass null to remove the start time; the download then stays paused until a person resumes it.
   */
  async setStart(id: string, startAt: number | null): Promise<ScheduleState> {
    if (startAt === null) {
      if (this.startAtById.delete(id)) await this.saveAndBroadcast()
      return this.getState()
    }
    this.assertValidStart(startAt)

    const item = this.manager.get(id)
    if (item === null) throw new Error('Download was not found.')
    if (item.status === 'queued' || item.status === 'downloading') {
      await this.manager.pause(id)
    } else if (item.status === 'merging') {
      throw new Error('This download is being finished and cannot be scheduled right now.')
    } else if (item.status !== 'paused') {
      throw new Error('Only a waiting, running or paused download can be scheduled.')
    }

    // A person now decides when it runs, so the window no longer resumes it.
    this.pausedByWindow.delete(id)
    this.startAtById.set(id, startAt)
    await this.saveAndBroadcast()
    return this.getState()
  }

  /** Register a start time for a download that was just added in the paused state. */
  async adopt(id: string, startAt: number): Promise<void> {
    this.assertValidStart(startAt)
    this.startAtById.set(id, startAt)
    await this.saveAndBroadcast()
  }

  /** Check the clock once. Runs one at a time; a request made while one is running is run right after it. */
  tick(): Promise<void> {
    if (this.tickPromise !== null) {
      this.tickAgain = true
      return this.tickPromise
    }
    this.tickPromise = this.runTicks().finally(() => {
      this.tickPromise = null
    })
    return this.tickPromise
  }

  private async runTicks(): Promise<void> {
    try {
      do {
        this.tickAgain = false
        if (this.disposed) return
        const open = this.canStart()
        if (open !== this.lastOpen) {
          this.lastOpen = open
          if (open) await this.openWindow()
          else await this.closeWindow()
        }
        await this.startDue()
      } while (this.tickAgain)
    } catch (error) {
      this.log(`schedule check failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.broadcastIfChanged()
  }

  /** The window closed: pause what is running. Queued downloads wait behind the start gate. */
  private async closeWindow(): Promise<void> {
    const running = this.manager.list().filter((item) => item.status === 'downloading')
    if (running.length > 0) this.log(`window closed: pausing ${running.length} download(s)`)
    const results = await Promise.allSettled(running.map((item) => this.manager.pause(item.id)))
    results.forEach((result, index) => {
      const item = running[index]
      if (item === undefined) return
      // Only a pause that really happened is remembered, so a download that finished meanwhile is left alone.
      if (result.status === 'fulfilled') this.pausedByWindow.add(item.id)
    })
    await this.saveAndBroadcast()
  }

  /** The window opened: continue exactly the downloads it paused, then start what was waiting. */
  private async openWindow(): Promise<void> {
    const ids = [...this.pausedByWindow]
    this.pausedByWindow.clear()
    if (ids.length > 0) this.log(`window opened: resuming ${ids.length} download(s)`)
    for (const id of ids) {
      const item = this.manager.get(id)
      // A download with its own start time keeps waiting for it.
      if (item?.status !== 'paused' || this.startAtById.has(id)) continue
      try {
        await this.manager.resume(id)
      } catch {
        // It changed state meanwhile (a person cancelled it, say); nothing to resume.
      }
    }
    this.manager.kick()
    await this.saveAndBroadcast()
  }

  /** Continue every download whose own start time has arrived. */
  private async startDue(): Promise<void> {
    const now = this.now()
    const due = [...this.startAtById].filter(([, time]) => time <= now).map(([id]) => id)
    if (due.length === 0) return
    for (const id of due) {
      this.startAtById.delete(id)
      const item = this.manager.get(id)
      if (item?.status !== 'paused') continue
      try {
        // It becomes "queued"; the start gate still decides whether it may begin (the window may be closed).
        await this.manager.resume(id)
        this.log(`start time reached for ${id}`)
      } catch {
        // Cancelled or removed in the meantime.
      }
    }
    await this.saveAndBroadcast()
  }

  /** Forget downloads that are gone or are no longer paused (a person started or cancelled them). */
  private prune(items: readonly DownloadItemView[]): boolean {
    const statusById = new Map(items.map((item) => [item.id, item.status]))
    let changed = false
    for (const id of [...this.pausedByWindow]) {
      if (statusById.get(id) !== 'paused') {
        this.pausedByWindow.delete(id)
        changed = true
      }
    }
    for (const id of [...this.startAtById.keys()]) {
      if (statusById.get(id) !== 'paused') {
        this.startAtById.delete(id)
        changed = true
      }
    }
    return changed
  }

  private onItemsChanged(items: DownloadItemView[]): void {
    if (this.disposed) return
    if (this.prune(items)) void this.saveAndBroadcast()
  }

  private async save(): Promise<void> {
    try {
      await this.store.save({
        config: { ...this.config },
        pausedByWindow: [...this.pausedByWindow],
        startAtById: Object.fromEntries(this.startAtById)
      })
    } catch (error) {
      this.log(`could not save the schedule: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async saveAndBroadcast(): Promise<void> {
    await this.save()
    this.broadcastIfChanged()
  }

  private broadcastIfChanged(): void {
    if (this.disposed) return
    const state = this.getState()
    const snapshot = JSON.stringify(state)
    if (snapshot === this.lastBroadcast) return
    this.lastBroadcast = snapshot
    for (const listener of this.listeners) {
      try {
        listener(state)
      } catch {
        // A broken listener must not stop the schedule.
      }
    }
  }
}
