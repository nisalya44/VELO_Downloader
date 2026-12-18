import { basename } from 'node:path'
import { DownloadQueue } from './DownloadQueue.ts'
import {
  normalizeInterruptedDownloads,
  toDownloadItemView,
  type DownloadRecord
} from './DownloadTypes.ts'
import type { DownloadItemView, DownloadStageId, DownloadStageState, DownloadStageView } from '@shared/downloads'
import type { DownloadRepository } from './DownloadRepository.ts'

export interface DownloadProgressUpdate {
  receivedBytes: number
  totalBytes?: number | null
  etag?: string | null
  lastModified?: string | null
  acceptRanges?: boolean | null
  /** Absolute managed paths become durable as soon as the executor allocates them. */
  filePath?: string
  partialPath?: string
  speedBytesPerSec?: number | null
  etaSeconds?: number | null
  /** 'merging' while FFmpeg assembles the final file. Omit to keep the current phase. */
  phase?: 'downloading' | 'merging'
  /**
   * Correct the displayed name/container when the real file type differs from the
   * planned one. Must be supplied together with filePath and partialPath.
   */
  fileName?: string
  container?: string | null
}

export interface DownloadExecutionResult {
  /** Absolute destination path after the worker has safely finalized the file. */
  filePath: string
  /** Null after successful finalization; otherwise retain the managed partial path. */
  partialPath?: string | null
  receivedBytes?: number
  totalBytes?: number | null
  etag?: string | null
  lastModified?: string | null
  acceptRanges?: boolean | null
  /** The final file already exists, so a pause or cancel arriving now must not undo the completion. */
  published?: boolean
  /** Something minor that went wrong; shown on the completed download. */
  warning?: string | null
  /** A small embedded picture (data: URI) for the download list, when one was found along the way. */
  thumbnailUrl?: string | null
}

/** One step of a download changing state (for example "captions" becoming "done"). */
export interface DownloadStageUpdate {
  id: DownloadStageId
  state: DownloadStageState
  /** A short note shown with a 'warning' step. */
  message?: string | null
}

/** Shown for a step that was still waiting or running when the file was finalized. */
export const STAGE_STOPPED_MESSAGE = 'Stopped before it finished.'

export interface DownloadExecutionContext {
  signal: AbortSignal
  /** Persist a normal checkpoint and publish a renderer-safe snapshot. */
  reportProgress(update: DownloadProgressUpdate): Promise<void>
  /**
   * Persist the final on-disk checkpoint even after signal abort.
   * Executors call this only after syncing and closing the partial file.
   */
  flushProgress(update: DownloadProgressUpdate): Promise<void>
  /**
   * Declares the separate steps of this download, in order. The first one starts as active, the rest wait.
   * Only worth calling for more than one step; a single-step download shows no steps at all.
   */
  reportStages?(plan: readonly DownloadStageId[]): Promise<void>
  /** Moves one declared step to a new state. Unknown steps are ignored. Works after a stop request too. */
  reportStage?(update: DownloadStageUpdate): Promise<void>
}

/**
 * The transport adapter is deliberately injected. Phase 5B's HTTP worker will
 * implement this contract; DownloadManager itself never opens network sockets.
 */
export type DownloadExecutor = (
  record: Readonly<DownloadRecord>,
  context: DownloadExecutionContext
) => Promise<DownloadExecutionResult>

export interface DownloadManagerOptions {
  queue?: DownloadQueue
  now?: () => number
}

export interface DownloadAddOptions {
  /**
   * Store the download as "paused" instead of starting it. Used for a download that should wait for
   * its own start time: it never begins, not even for a moment.
   */
  startPaused?: boolean
}

export type DownloadManagerListener = (items: DownloadItemView[]) => void
export type DownloadStopReason = 'pause' | 'cancel' | 'shutdown'

export type DownloadManagerErrorCode =
  | 'NOT_INITIALIZED'
  | 'SHUTTING_DOWN'
  | 'NOT_FOUND'
  | 'DUPLICATE_ID'
  | 'INVALID_RECORD'
  | 'INVALID_TRANSITION'
  | 'ACTIVE_DOWNLOAD'

export class DownloadManagerError extends Error {
  readonly code: DownloadManagerErrorCode

  constructor(message: string, code: DownloadManagerErrorCode) {
    super(message)
    this.name = 'DownloadManagerError'
    this.code = code
  }
}

/**
 * Main-process owner of download records and lifecycle transitions.
 *
 * DownloadQueue only schedules IDs. DownloadManager owns records, repository
 * writes, status changes, worker cancellation, and renderer-safe projections.
 * It intentionally does not close the repository; the application shutdown
 * coordinator must await manager.shutdown() before repository.close().
 */
export class DownloadManager {
  private readonly queue: DownloadQueue
  private readonly now: () => number
  private readonly records = new Map<string, DownloadRecord>()
  private readonly listeners = new Set<DownloadManagerListener>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly workerPromises = new Map<string, Promise<void>>()
  private readonly stopReasons = new Map<string, DownloadStopReason>()
  private readonly metrics = new Map<
    string,
    { speedBytesPerSec: number | null; etaSeconds: number | null }
  >()
  private readonly writeChains = new Map<string, Promise<void>>()

  private initialized = false
  private initializing: Promise<void> | null = null
  private accepting = true
  private shuttingDown = false
  private shutdownPromise: Promise<void> | null = null
  private pumping = false
  private emitTimer: ReturnType<typeof setTimeout> | null = null
  private lastEmitAt = 0
  private readonly repository: DownloadRepository
  private readonly executor: DownloadExecutor
  /** While this says no, queued downloads wait. Set by the download schedule. */
  private canStart: () => boolean = () => true

  constructor(
    repository: DownloadRepository,
    executor: DownloadExecutor,
    options: DownloadManagerOptions = {}
  ) {
    this.repository = repository
    this.executor = executor
    this.queue = options.queue ?? new DownloadQueue()
    this.now = options.now ?? Date.now
  }

  /** Load persisted records, normalize interrupted transfers, then schedule queued work. */
  initialize(): Promise<void> {
    if (this.initialized) return Promise.resolve()
    if (this.initializing) return this.initializing

    this.initializing = this.initializeInternal().finally(() => {
      this.initializing = null
    })
    return this.initializing
  }

  private async initializeInternal(): Promise<void> {
    try {
      const stored = await this.repository.list()
      const recovered = normalizeInterruptedDownloads(stored, this.now())

      for (let index = 0; index < recovered.length; index += 1) {
        const record = recovered[index]
        if (!record) continue
        if (this.records.has(record.id)) {
          throw new DownloadManagerError(
            `Persistent download repository contains duplicate ID \"${record.id}\".`,
            'INVALID_RECORD'
          )
        }
        this.assertRecord(record)
        this.records.set(record.id, { ...record })
        const original = stored[index]
        if (original && (original.status !== record.status || original.updatedAt !== record.updatedAt)) {
          await this.persist(record)
        }
      }

      for (const record of this.records.values()) {
        if (record.status === 'queued') this.queue.enqueue(record.id)
      }

      this.initialized = true
      this.emit()
      this.pump()
    } catch (error) {
      // Permit a clean retry after a transient repository or validation failure.
      this.records.clear()
      for (const id of this.queue.snapshot().pendingIds) this.queue.removePending(id)
      throw error
    }
  }

  /**
   * Decide whether queued downloads may begin. Downloads that are already running are not touched;
   * the caller pauses those itself. Call kick() when the answer changes from no to yes.
   */
  setStartGate(canStart: () => boolean): void {
    this.canStart = canStart
  }

  /** Start whatever is waiting and allowed to start. Safe to call at any time. */
  kick(): void {
    this.pump()
  }

  /** Add a new queued record. Source URLs remain main-process-only. */
  async add(record: DownloadRecord, options: DownloadAddOptions = {}): Promise<DownloadItemView> {
    this.assertReadyForMutation()
    this.assertRecord(record)
    if (record.status !== 'queued') {
      throw new DownloadManagerError('New downloads must enter the queue with status "queued".', 'INVALID_RECORD')
    }
    if (this.records.has(record.id)) {
      throw new DownloadManagerError(`Download "${record.id}" already exists.`, 'DUPLICATE_ID')
    }

    const held = options.startPaused === true
    const queued: DownloadRecord = {
      ...record,
      status: held ? 'paused' : 'queued',
      errorMessage: null,
      completedAt: null,
      updatedAt: this.now()
    }
    await this.persist(queued)
    this.records.set(queued.id, queued)
    if (!held) this.queue.enqueue(queued.id)
    this.emit()
    if (!held) this.pump()
    return this.toView(this.requireRecord(queued.id))
  }

  list(): DownloadItemView[] {
    this.assertInitialized()
    return [...this.records.values()]
      .map((record) => this.toView(record))
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  get(id: string): DownloadItemView | null {
    this.assertInitialized()
    const record = this.records.get(id)
    return record ? this.toView(record) : null
  }

  /** Private record access for trusted main-process services only; never expose over IPC. */
  getRecordForMainProcess(id: string): DownloadRecord | null {
    this.assertInitialized()
    const record = this.records.get(id)
    return record ? { ...record } : null
  }

  subscribe(listener: DownloadManagerListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setMaxConcurrent(maxConcurrent: number): void {
    this.assertInitialized()
    this.queue.setMaxConcurrent(maxConcurrent)
    this.pump()
  }

  async pause(id: string): Promise<void> {
    this.assertReadyForMutation()
    const record = this.requireRecord(id)

    if (record.status === 'queued') {
      this.queue.removePending(id)
      await this.updateRecord({ ...record, status: 'paused', updatedAt: this.now(), errorMessage: null })
      return
    }
    if (record.status !== 'downloading') {
      throw new DownloadManagerError(`Cannot pause a download in status "${record.status}".`, 'INVALID_TRANSITION')
    }

    await this.stopActive(id, 'pause')
  }

  async resume(id: string): Promise<void> {
    this.assertReadyForMutation()
    const record = this.requireRecord(id)
    if (record.status === 'queued') return
    if (record.status !== 'paused') {
      throw new DownloadManagerError(`Cannot resume a download in status "${record.status}".`, 'INVALID_TRANSITION')
    }

    const queued: DownloadRecord = {
      ...record,
      status: 'queued',
      errorMessage: null,
      updatedAt: this.now()
    }
    await this.updateRecord(queued)
    this.queue.enqueue(id)
    this.emit()
    this.pump()
  }

  async retry(id: string): Promise<void> {
    this.assertReadyForMutation()
    const record = this.requireRecord(id)
    if (record.status !== 'failed' && record.status !== 'cancelled') {
      throw new DownloadManagerError(`Cannot retry a download in status "${record.status}".`, 'INVALID_TRANSITION')
    }

    const queued: DownloadRecord = {
      ...record,
      status: 'queued',
      errorMessage: null,
      completedAt: null,
      updatedAt: this.now()
    }
    await this.updateRecord(queued)
    this.queue.enqueue(id)
    this.emit()
    this.pump()
  }

  async cancel(id: string): Promise<void> {
    this.assertReadyForMutation()
    const record = this.requireRecord(id)
    if (record.status === 'queued') {
      this.queue.removePending(id)
      await this.updateRecord({ ...record, status: 'cancelled', updatedAt: this.now(), errorMessage: null })
      return
    }
    if (record.status === 'downloading' || record.status === 'merging') {
      await this.stopActive(id, 'cancel')
      return
    }
    if (record.status === 'paused' || record.status === 'failed') {
      await this.updateRecord({ ...record, status: 'cancelled', updatedAt: this.now(), errorMessage: null })
      return
    }
    throw new DownloadManagerError(`Cannot cancel a download in status "${record.status}".`, 'INVALID_TRANSITION')
  }

  /** Remove a record. Active work is aborted and settled before its row is deleted. */
  async remove(id: string): Promise<void> {
    this.assertReadyForMutation()
    const record = this.requireRecord(id)
    if (record.status === 'downloading' || record.status === 'merging') await this.stopActive(id, 'cancel')
    else if (record.status === 'queued') this.queue.removePending(id)

    await this.repository.remove(id)
    this.records.delete(id)
    this.metrics.delete(id)
    this.emit()
  }

  /**
   * Stop active workers and flush their last checkpoints.
   * Active records remain "downloading" on disk so startup recovery converts
   * them back to "queued". The repository is closed by the app after this resolves.
   */
  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise

    this.accepting = false
    this.shuttingDown = true
    for (const [id, controller] of this.controllers) {
      this.stopReasons.set(id, 'shutdown')
      controller.abort('shutdown')
    }

    this.shutdownPromise = (async () => {
      await Promise.all([...this.workerPromises.values()])
      await Promise.all([...this.writeChains.values()])
    })()
    return this.shutdownPromise
  }

  get queueSnapshot() {
    return this.queue.snapshot()
  }

  private pump(): void {
    if (!this.initialized || this.shuttingDown || this.pumping) return
    this.pumping = true
    try {
      while (!this.shuttingDown) {
        if (!this.canStart()) break
        const id = this.queue.claimNext()
        if (id === null) break
        const record = this.records.get(id)
        if (!record || record.status !== 'queued') {
          this.queue.release(id)
          continue
        }

        const controller = new AbortController()
        this.controllers.set(id, controller)
        this.stopReasons.delete(id)
        const downloading: DownloadRecord = {
          ...record,
          status: 'downloading',
          errorMessage: null,
          updatedAt: this.now()
        }
        this.records.set(id, downloading)
        this.emit()
        const worker = this.runWorker(id, downloading, controller)
        this.workerPromises.set(id, worker)
      }
    } finally {
      this.pumping = false
    }
  }

  private async runWorker(
    id: string,
    initialRecord: DownloadRecord,
    controller: AbortController
  ): Promise<void> {
    try {
      await this.persist(initialRecord)
      if (controller.signal.aborted) {
        await this.applyStopResult(id)
        return
      }

      const result = await this.executor({ ...initialRecord }, {
        signal: controller.signal,
        reportProgress: async (update) => this.reportProgress(id, controller, update),
        flushProgress: async (update) => this.flushProgress(id, update),
        reportStages: async (plan) => this.reportStages(id, plan),
        reportStage: async (update) => this.reportStage(id, update)
      })

      const stopReason = this.stopReasons.get(id)
      if (stopReason && !result?.published) {
        await this.applyStopResult(id)
        return
      }

      if (!result || typeof result.filePath !== 'string' || result.filePath.trim() === '') {
        throw new Error('Download worker returned an invalid final file path.')
      }

      const current = this.requireRecord(id)
      await this.updateRecord({
        ...current,
        filePath: result.filePath,
        // The saved file may carry a number ("Name (1).mp4") when the name was already taken; show that name.
        fileName: basename(result.filePath) || current.fileName,
        partialPath: result.partialPath === undefined ? current.partialPath : result.partialPath,
        receivedBytes: result.receivedBytes ?? current.receivedBytes,
        totalBytes: result.totalBytes === undefined ? current.totalBytes : result.totalBytes,
        etag: result.etag === undefined ? current.etag : result.etag,
        lastModified: result.lastModified === undefined ? current.lastModified : result.lastModified,
        acceptRanges: result.acceptRanges === undefined ? current.acceptRanges : result.acceptRanges,
        thumbnailUrl: result.thumbnailUrl === undefined ? current.thumbnailUrl : result.thumbnailUrl,
        ...this.finishedStages(current.stages, result.warning ?? null),
        status: 'completed',
        errorMessage: result.warning ?? null,
        completedAt: this.now(),
        updatedAt: this.now()
      })
    } catch (error) {
      const stopReason = this.stopReasons.get(id)
      try {
        if (stopReason) {
          await this.applyStopResult(id)
        } else {
          const current = this.records.get(id)
          if (current) {
            await this.updateRecord({
              ...current,
              status: 'failed',
              errorMessage: this.safeErrorMessage(error),
              updatedAt: this.now()
            })
          }
        }
      } catch {
        // Do not create an unhandled worker rejection if storage itself is failing.
        // Keep the latest in-memory state; restart recovery will reconcile durable rows.
      }
    } finally {
      this.controllers.delete(id)
      this.stopReasons.delete(id)
      this.workerPromises.delete(id)
      this.metrics.delete(id)
      this.queue.release(id)
      this.emit()
      this.pump()
    }
  }

  private async reportProgress(
    id: string,
    controller: AbortController,
    update: DownloadProgressUpdate
  ): Promise<void> {
    if (controller.signal.aborted || this.stopReasons.has(id)) return
    await this.persistProgress(id, update)
  }

  /**
   * Persist a final checkpoint even after an abort. The HTTP executor calls
   * this only after flushing and closing its file handle, so pause and shutdown
   * cannot lose bytes written since the last periodic checkpoint.
   */
  private async flushProgress(id: string, update: DownloadProgressUpdate): Promise<void> {
    await this.persistProgress(id, update)
  }

  /** Declares the steps of a download. Only runs while the download is active. */
  private async reportStages(id: string, plan: readonly DownloadStageId[]): Promise<void> {
    const unique = plan.filter((stage, index) => plan.indexOf(stage) === index)
    if (unique.length < 2) return
    await this.changeStages(id, () =>
      unique.map((stage, index): DownloadStageView => ({
        id: stage,
        state: index === 0 ? 'active' : 'pending',
        message: null
      }))
    )
  }

  /** Moves one step to a new state and tells the window right away. */
  private async reportStage(id: string, update: DownloadStageUpdate): Promise<void> {
    await this.changeStages(id, (stages) =>
      stages.map((stage) =>
        stage.id === update.id
          ? {
              ...stage,
              state: update.state,
              message: update.state === 'warning' ? (update.message ?? STAGE_STOPPED_MESSAGE) : null
            }
          : stage
      )
    )
  }

  private async changeStages(
    id: string,
    change: (stages: readonly DownloadStageView[]) => DownloadStageView[]
  ): Promise<void> {
    const current = this.records.get(id)
    if (!current || (current.status !== 'downloading' && current.status !== 'merging')) return
    const stages = change(current.stages ?? [])
    if (JSON.stringify(stages) === JSON.stringify(current.stages ?? [])) return
    const next: DownloadRecord = { ...current, stages, updatedAt: this.now() }
    this.records.set(id, next)
    await this.persist(next)
    this.emit()
  }

  /**
   * Called when the file is final. A step that never got to finish (the download was paused,
   * cancelled or the app closed while captions or the thumbnail were still being added) is marked as
   * stopped, so the card never shows a step as running on a download that is already completed.
   */
  private finishedStages(
    stages: readonly DownloadStageView[] | undefined,
    warning: string | null
  ): { stages?: DownloadStageView[] } {
    if (stages === undefined || stages.length === 0) return {}
    return {
      stages: stages.map((stage): DownloadStageView => {
        if (stage.state !== 'pending' && stage.state !== 'active') return stage
        return warning === null
          ? { ...stage, state: 'done', message: null }
          : { ...stage, state: 'warning', message: STAGE_STOPPED_MESSAGE }
      })
    }
  }

  private async persistProgress(id: string, update: DownloadProgressUpdate): Promise<void> {
    this.assertProgress(update)
    const current = this.records.get(id)
    if (!current || (current.status !== 'downloading' && current.status !== 'merging')) return

    const next: DownloadRecord = {
      ...current,
      status: update.phase ?? current.status,
      fileName:
        update.fileName !== undefined
          ? update.fileName
          : update.filePath !== undefined
            ? basename(update.filePath) || current.fileName
            : current.fileName,
      container: update.container === undefined ? current.container : update.container,
      filePath: update.filePath === undefined ? current.filePath : update.filePath,
      partialPath: update.partialPath === undefined ? current.partialPath : update.partialPath,
      receivedBytes: update.receivedBytes,
      totalBytes: update.totalBytes === undefined ? current.totalBytes : update.totalBytes,
      etag: update.etag === undefined ? current.etag : update.etag,
      lastModified: update.lastModified === undefined ? current.lastModified : update.lastModified,
      acceptRanges: update.acceptRanges === undefined ? current.acceptRanges : update.acceptRanges,
      updatedAt: this.now()
    }
    this.records.set(id, next)
    if (update.speedBytesPerSec !== undefined || update.etaSeconds !== undefined) {
      this.metrics.set(id, {
        speedBytesPerSec: update.speedBytesPerSec ?? null,
        etaSeconds: update.etaSeconds ?? null
      })
    }
    await this.persist(next)
    this.emitThrottled()
  }

  private async stopActive(id: string, reason: Exclude<DownloadStopReason, 'shutdown'>): Promise<void> {
    const controller = this.controllers.get(id)
    const worker = this.workerPromises.get(id)
    if (!controller || !worker) {
      throw new DownloadManagerError(`Download "${id}" is marked active but has no worker.`, 'ACTIVE_DOWNLOAD')
    }
    this.stopReasons.set(id, reason)
    controller.abort(reason)
    await worker
  }

  private async applyStopResult(id: string): Promise<void> {
    const current = this.records.get(id)
    if (!current) return
    const reason = this.stopReasons.get(id)
    // Steps are planned again when the download restarts, so a stopped download keeps none.
    const { stages: _stopped, ...base } = current
    if (reason === 'pause') {
      await this.updateRecord({ ...base, status: 'paused', errorMessage: null, updatedAt: this.now() })
    } else if (reason === 'cancel') {
      await this.updateRecord({ ...base, status: 'cancelled', errorMessage: null, updatedAt: this.now() })
    } else if (reason === 'shutdown') {
      await this.updateRecord({ ...current, status: 'downloading', errorMessage: null, updatedAt: this.now() })
    }
  }

  private async updateRecord(record: DownloadRecord): Promise<void> {
    this.records.set(record.id, record)
    await this.persist(record)
    this.emit()
  }

  private async persist(record: DownloadRecord): Promise<void> {
    const previous = this.writeChains.get(record.id) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(() => this.repository.upsert({ ...record }))
    this.writeChains.set(record.id, next)
    try {
      await next
    } finally {
      if (this.writeChains.get(record.id) === next) this.writeChains.delete(record.id)
    }
  }

  private toView(record: DownloadRecord): DownloadItemView {
    const view = toDownloadItemView(record)
    const metrics = this.metrics.get(record.id)
    return {
      ...view,
      speedBytesPerSec: metrics?.speedBytesPerSec ?? null,
      etaSeconds: metrics?.etaSeconds ?? null
    }
  }

  /** Progress ticks are batched so the UI gets at most ~4 updates a second. */
  private emitThrottled(): void {
    if (this.emitTimer !== null) return
    const wait = Math.max(0, 250 - (Date.now() - this.lastEmitAt))
    if (wait === 0) {
      this.emit()
      return
    }
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.emit()
    }, wait)
    this.emitTimer.unref?.()
  }

  private emit(): void {
    if (this.emitTimer !== null) {
      clearTimeout(this.emitTimer)
      this.emitTimer = null
    }
    this.lastEmitAt = Date.now()
    if (this.listeners.size === 0 || !this.initialized) return
    const snapshot = this.list()
    for (const listener of this.listeners) {
      try {
        listener(snapshot.map((item) => ({ ...item })))
      } catch {
        // A renderer subscription must not break the main-process download engine.
      }
    }
  }

  private requireRecord(id: string): DownloadRecord {
    const record = this.records.get(id)
    if (!record) throw new DownloadManagerError(`Download "${id}" was not found.`, 'NOT_FOUND')
    return record
  }

  private assertRecord(record: DownloadRecord): void {
    if (!record || typeof record !== 'object') {
      throw new DownloadManagerError('Download record must be an object.', 'INVALID_RECORD')
    }
    if (typeof record.id !== 'string' || record.id.trim() === '') {
      throw new DownloadManagerError('Download ID must be a non-empty string.', 'INVALID_RECORD')
    }
    if (typeof record.sourceUrl !== 'string') {
      throw new DownloadManagerError('Download source URL must be a string.', 'INVALID_RECORD')
    }
    let parsed: URL
    try {
      parsed = new URL(record.sourceUrl)
    } catch {
      throw new DownloadManagerError('Download source URL must be an absolute HTTP or HTTPS URL.', 'INVALID_RECORD')
    }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
      throw new DownloadManagerError('Only credential-free HTTP and HTTPS download URLs are allowed.', 'INVALID_RECORD')
    }
    if (typeof record.fileName !== 'string' || record.fileName.trim() === '') {
      throw new DownloadManagerError('Download file name must be non-empty.', 'INVALID_RECORD')
    }
    if (!Number.isFinite(record.receivedBytes) || record.receivedBytes < 0) {
      throw new DownloadManagerError('Received byte count must be a non-negative finite number.', 'INVALID_RECORD')
    }
    if (record.totalBytes !== null && (!Number.isFinite(record.totalBytes) || record.totalBytes < 0)) {
      throw new DownloadManagerError('Total byte count must be null or a non-negative finite number.', 'INVALID_RECORD')
    }
  }

  private assertProgress(update: DownloadProgressUpdate): void {
    if (!update || !Number.isFinite(update.receivedBytes) || update.receivedBytes < 0) {
      throw new TypeError('Progress receivedBytes must be a non-negative finite number.')
    }
    if (update.totalBytes !== undefined && update.totalBytes !== null &&
      (!Number.isFinite(update.totalBytes) || update.totalBytes < 0)) {
      throw new TypeError('Progress totalBytes must be null or a non-negative finite number.')
    }
    if (update.speedBytesPerSec !== undefined && update.speedBytesPerSec !== null &&
      (!Number.isFinite(update.speedBytesPerSec) || update.speedBytesPerSec < 0)) {
      throw new TypeError('Progress speedBytesPerSec must be null or a non-negative finite number.')
    }
    if (update.etaSeconds !== undefined && update.etaSeconds !== null &&
      (!Number.isFinite(update.etaSeconds) || update.etaSeconds < 0)) {
      throw new TypeError('Progress etaSeconds must be null or a non-negative finite number.')
    }
    const hasFilePath = update.filePath !== undefined
    const hasPartialPath = update.partialPath !== undefined
    if (hasFilePath !== hasPartialPath) {
      throw new TypeError('Progress filePath and partialPath must be supplied together.')
    }
    if (hasFilePath && (
      typeof update.filePath !== 'string' ||
      update.filePath.trim() === '' ||
      typeof update.partialPath !== 'string' ||
      update.partialPath.trim() === ''
    )) {
      throw new TypeError('Progress filePath and partialPath must be non-empty paths.')
    }
    if (update.phase !== undefined && update.phase !== 'downloading' && update.phase !== 'merging') {
      throw new TypeError('Progress phase must be "downloading" or "merging".')
    }
    if ((update.fileName !== undefined || update.container !== undefined) && !hasFilePath) {
      throw new TypeError('Progress fileName and container changes must be supplied with filePath and partialPath.')
    }
    if (update.fileName !== undefined && (typeof update.fileName !== 'string' || update.fileName.trim() === '')) {
      throw new TypeError('Progress fileName must be a non-empty string.')
    }
  }

  private safeErrorMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : 'Download failed.'
    return message
      .replace(/https?:\/\/[^\s"'<>]+/gi, '[source URL]')
      .slice(0, 300) || 'Download failed.'
  }

  private assertInitialized(): void {
    if (!this.initialized) {
      throw new DownloadManagerError('DownloadManager.initialize() must complete before use.', 'NOT_INITIALIZED')
    }
  }

  private assertReadyForMutation(): void {
    this.assertInitialized()
    if (!this.accepting || this.shuttingDown) {
      throw new DownloadManagerError('DownloadManager is shutting down and cannot accept new work.', 'SHUTTING_DOWN')
    }
  }
}
