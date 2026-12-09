import { rename } from 'node:fs/promises'

/**
 * Shared helpers for the steps that run after a file is saved (adding captions and the thumbnail).
 * The file itself is already safe by then, so these steps must never look like the download failed.
 */

/** Shown when pause, cancel or closing the app interrupts those extra steps. */
export const STOPPED_NOTE = 'The file was saved, but adding its captions and thumbnail was stopped before it finished.'

const AUDIO_EXTENSIONS = new Set(['.m4a', '.mp3'])

/** "video" or "audio file", so a warning about an .m4a does not call it a video. */
export function savedNoun(extension: string): 'video' | 'audio file' {
  return AUDIO_EXTENSIONS.has(extension.toLowerCase()) ? 'audio file' : 'video'
}

/**
 * Time allowed for re-writing a finished file with FFmpeg. A fixed limit cuts off big videos on a
 * slow disk, so the limit grows with the file: the base time plus one second per 3 MiB.
 */
export function remuxTimeoutMs(baseMs: number, sizeBytes: number | null | undefined): number {
  const size = typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0
  return baseMs + Math.ceil(size / (3 * 1024 * 1024)) * 1000
}

const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES'])
const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [150, 400, 900, 1800, 3000]

export interface ReplaceFileOptions {
  signal?: AbortSignal
  /** Pauses between tries. Injectable for tests. */
  delaysMs?: readonly number[]
  rename?: (from: string, to: string) => Promise<void>
  sleep?: (ms: number) => Promise<void>
}

/** True when the error means another program has the file open (common on Windows right after it is saved). */
export function isFileLockedError(error: unknown): boolean {
  const code = error instanceof Error && 'code' in error ? (error as NodeJS.ErrnoException).code : undefined
  return code !== undefined && LOCKED.has(code)
}

/**
 * Moves a finished file over the original. On Windows the original is often held open for a moment by a
 * virus scanner, the search indexer or a media player, which makes the rename fail with EPERM/EBUSY.
 * Those errors are retried a few times with growing pauses; any other error is thrown straight away.
 */
export async function replaceFile(from: string, to: string, options: ReplaceFileOptions = {}): Promise<void> {
  const move = options.rename ?? rename
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const delays = options.delaysMs ?? DEFAULT_RETRY_DELAYS_MS
  for (let attempt = 0; ; attempt += 1) {
    try {
      await move(from, to)
      return
    } catch (error) {
      const delay = delays[attempt]
      if (delay === undefined || !isFileLockedError(error) || options.signal?.aborted) throw error
      await sleep(delay)
    }
  }
}

/** A short reason for a log line or a warning, or an empty string when the cause is not worth naming. */
export function failureHint(error: unknown): string {
  return isFileLockedError(error) ? ' (the file is open in another program)' : ''
}
