import type { DownloadRepository } from './DownloadRepository.ts'
import {
  normalizeInterruptedDownloads
} from './DownloadTypes.ts'

export interface DownloadRecoveryReport {
  scanned: number
  recoveredIds: string[]
  preservedPaused: number
  preservedCompleted: number
}

/**
 * Reconciles persisted transfer states after application startup.
 *
 * This stage repairs interrupted job states only. Actual partial-file
 * size and server-validator verification belongs to the download engine.
 */
export async function recoverInterruptedDownloads(
  repository: DownloadRepository,
  now = Date.now()
): Promise<DownloadRecoveryReport> {
  if (!Number.isSafeInteger(now) || now < 0) {
    throw new Error('Invalid recovery timestamp')
  }

  const records = await repository.list()
  const normalized = normalizeInterruptedDownloads(records, now)
  const recoveredIds: string[] = []

  let preservedPaused = 0
  let preservedCompleted = 0

  for (let index = 0; index < records.length; index += 1) {
    const original = records[index]
    const recovered = normalized[index]

    if (!original || !recovered) continue

    if (recovered.status !== original.status) {
      // Preserve byte counts, partial path, validators and creation time.
      await repository.upsert(recovered)
      recoveredIds.push(recovered.id)
    }

    if (recovered.status === 'paused') preservedPaused += 1
    if (recovered.status === 'completed') preservedCompleted += 1
  }

  return {
    scanned: records.length,
    recoveredIds,
    preservedPaused,
    preservedCompleted
  }
}
