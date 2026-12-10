import { parseDetectionPopoutHash, type DetectionMode } from '@shared/detection'

/**
 * Incognito windows load VELO's page with ?mode=incognito. The main process decides this when it
 * creates the window; the page only reads it to pick the theme and the start page.
 */
export const isIncognitoWindow: boolean =
  new URLSearchParams(window.location.search).get('mode') === 'incognito'

/** The detection list this page should show on its own, or null when it is the normal VELO window. */
export function readDetectionPopoutMode(hash: string = window.location.hash): DetectionMode | null {
  return parseDetectionPopoutHash(hash)
}
