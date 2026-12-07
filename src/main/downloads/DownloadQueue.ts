/**
 * In-memory FIFO scheduler for download IDs.
 *
 * This class deliberately does not own download records, persistence, network
 * requests, or status transitions. DownloadManager remains responsible for
 * those concerns and uses claimNext()/release() to manage worker slots.
 */
export const DEFAULT_MAX_CONCURRENT_DOWNLOADS = 3
export const MAX_CONCURRENT_DOWNLOADS = 8

export interface DownloadQueueSnapshot {
  /** IDs waiting to acquire a worker slot, in FIFO order. */
  pendingIds: string[]
  /** IDs that currently hold worker slots, in start order. */
  activeIds: string[]
  maxConcurrent: number
}

export class DownloadQueue {
  private readonly pending: string[] = []
  private readonly active = new Set<string>()
  private concurrency: number

  constructor(maxConcurrent = DEFAULT_MAX_CONCURRENT_DOWNLOADS) {
    this.assertConcurrency(maxConcurrent)
    this.concurrency = maxConcurrent
  }

  /**
   * Adds an ID to the end of the queue.
   * Returns false when the ID is already pending or active.
   */
  enqueue(id: string): boolean {
    this.assertId(id)

    if (this.has(id)) return false

    this.pending.push(id)
    return true
  }

  /** Removes an ID only while it is still waiting. Active jobs must be stopped by the manager. */
  removePending(id: string): boolean {
    this.assertId(id)

    const index = this.pending.indexOf(id)
    if (index === -1) return false

    this.pending.splice(index, 1)
    return true
  }

  /**
   * Reserves the next FIFO item when a worker slot is available.
   * The returned ID becomes active until release() is called.
   */
  claimNext(): string | null {
    if (this.active.size >= this.concurrency) return null

    const id = this.pending.shift()
    if (id === undefined) return null

    this.active.add(id)
    return id
  }

  /** Releases a worker slot. Returns false when the ID was not active. */
  release(id: string): boolean {
    this.assertId(id)
    return this.active.delete(id)
  }

  /** Changes the number of worker slots without interrupting active jobs. */
  setMaxConcurrent(maxConcurrent: number): void {
    this.assertConcurrency(maxConcurrent)
    this.concurrency = maxConcurrent
  }

  has(id: string): boolean {
    this.assertId(id)
    return this.active.has(id) || this.pending.includes(id)
  }

  isPending(id: string): boolean {
    this.assertId(id)
    return this.pending.includes(id)
  }

  isActive(id: string): boolean {
    this.assertId(id)
    return this.active.has(id)
  }

  get pendingCount(): number {
    return this.pending.length
  }

  get activeCount(): number {
    return this.active.size
  }

  get availableSlots(): number {
    return Math.max(0, this.concurrency - this.active.size)
  }

  get maxConcurrent(): number {
    return this.concurrency
  }

  /** Returns defensive copies so callers cannot mutate internal queue state. */
  snapshot(): DownloadQueueSnapshot {
    return {
      pendingIds: [...this.pending],
      activeIds: [...this.active],
      maxConcurrent: this.concurrency
    }
  }

  private assertId(id: string): void {
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new TypeError('Download queue ID must be a non-empty string.')
    }
  }

  private assertConcurrency(value: number): void {
    if (
      !Number.isInteger(value) ||
      value < 1 ||
      value > MAX_CONCURRENT_DOWNLOADS
    ) {
      throw new RangeError(
        `Maximum concurrent downloads must be an integer between 1 and ${MAX_CONCURRENT_DOWNLOADS}.`
      )
    }
  }
}
