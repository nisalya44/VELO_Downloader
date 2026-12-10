import { z } from 'zod'

/** The three lists the detection panel can show. */
export const DETECTION_MODES = ['video', 'audio', 'image'] as const
export type DetectionMode = (typeof DETECTION_MODES)[number]

/** Validates the mode the UI asks the main process to open in a separate window. */
export const detectionModeSchema = z.enum(DETECTION_MODES)

/** Detection API exposed to the trusted UI as window.velo.detection. */
export interface DetectionApi {
  /** Opens (or re-uses) the separate detection window, showing the given list. */
  popOut(mode: DetectionMode): void
}

const POPOUT_HASH_PREFIX = '#velo-detection='

/** The address hash that makes VELO's page render the detection window instead of the full app. */
export function detectionPopoutHash(mode: DetectionMode): string {
  return `${POPOUT_HASH_PREFIX}${mode}`
}

/** The mode named by a detection-window hash, or null when the hash is not one. */
export function parseDetectionPopoutHash(hash: string): DetectionMode | null {
  if (!hash.startsWith(POPOUT_HASH_PREFIX)) return null
  const parsed = detectionModeSchema.safeParse(hash.slice(POPOUT_HASH_PREFIX.length))
  return parsed.success ? parsed.data : null
}
