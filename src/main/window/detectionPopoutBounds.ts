export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Preferred size of the detection window; it is always smaller than the VELO window it belongs to. */
export const POPOUT_WIDTH = 420
export const POPOUT_HEIGHT = 640
export const POPOUT_MIN_WIDTH = 340
export const POPOUT_MIN_HEIGHT = 420
/** Gap kept between the detection window and the VELO window's right edge, and below its top edge. */
const EDGE_GAP = 32
const TOP_GAP = 72
/** The detection window is at least this much shorter than the VELO window. */
const HEIGHT_MARGIN = 80

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

/**
 * Where the detection window opens: near the right side of the VELO window, smaller than it, and
 * fully inside the screen's work area. All values are whole DIPs.
 */
export function computePopoutBounds(parent: Box, workArea: Box): Box {
  const width = Math.round(clamp(POPOUT_WIDTH, POPOUT_MIN_WIDTH, Math.min(parent.width - 2 * EDGE_GAP, workArea.width)))
  const height = Math.round(
    clamp(POPOUT_HEIGHT, POPOUT_MIN_HEIGHT, Math.min(parent.height - HEIGHT_MARGIN, workArea.height))
  )

  const wantedX = parent.x + parent.width - width - EDGE_GAP
  const wantedY = parent.y + TOP_GAP

  const x = Math.round(clamp(wantedX, workArea.x, workArea.x + workArea.width - width))
  const y = Math.round(clamp(wantedY, workArea.y, workArea.y + workArea.height - height))

  return { x, y, width, height }
}
