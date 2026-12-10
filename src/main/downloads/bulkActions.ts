import {
  bulkActionApplies,
  type BulkDownloadAction,
  type BulkDownloadResult,
  type DownloadStatus
} from '../../shared/downloads.ts'

/** The few things the bulk actions need from the download manager (kept small so it can be tested). */
export interface BulkTarget {
  list(): ReadonlyArray<{ id: string; status: DownloadStatus }>
  pause(id: string): Promise<void>
  resume(id: string): Promise<void>
  retry(id: string): Promise<void>
  cancel(id: string): Promise<void>
  remove(id: string): Promise<void>
  /** Deletes a download's unfinished working files. Saved, completed files are never touched. */
  discardPartialFiles(id: string): Promise<void>
}

/**
 * Applies one action to every download it fits, one at a time, so a single problem never stops
 * the rest. Waiting downloads are paused before running ones so nothing new starts in between.
 */
export async function runBulkDownloadAction(action: BulkDownloadAction, target: BulkTarget): Promise<BulkDownloadResult> {
  const snapshot = target.list().filter((item) => bulkActionApplies(action, item.status))
  const ordered =
    action === 'pause-all'
      ? [...snapshot.filter((item) => item.status === 'queued'), ...snapshot.filter((item) => item.status !== 'queued')]
      : snapshot

  let affected = 0
  let failed = 0
  for (const item of ordered) {
    try {
      switch (action) {
        case 'pause-all':
          await target.pause(item.id)
          break
        case 'resume-all':
          await target.resume(item.id)
          break
        case 'retry-all':
          await target.retry(item.id)
          break
        case 'delete-unfinished':
        case 'delete-all':
          // Stop anything unfinished first, then clear its half-written files, then drop it from the list.
          if (item.status !== 'completed' && item.status !== 'cancelled') await target.cancel(item.id).catch(() => undefined)
          await target.discardPartialFiles(item.id)
          await target.remove(item.id)
          break
      }
      affected += 1
    } catch {
      failed += 1
    }
  }
  return { affected, failed }
}
