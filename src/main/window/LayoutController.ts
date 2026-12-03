import type { PageBounds } from '@shared/types'

type BoundsListener = (bounds: PageBounds) => void

/**
 * Holds the page-slot rectangle reported by the trusted UI.
 * Phase 3: TabManager subscribes and resizes the active website view to it.
 */
export class LayoutController {
  private pageBounds: PageBounds = { x: 0, y: 0, width: 0, height: 0 }
  private readonly listeners = new Set<BoundsListener>()

  setPageBounds(next: PageBounds): void {
    const current = this.pageBounds
    if (
      current.x === next.x &&
      current.y === next.y &&
      current.width === next.width &&
      current.height === next.height
    ) {
      return
    }

    this.pageBounds = next
    for (const listener of this.listeners) listener(next)
  }

  getPageBounds(): PageBounds {
    return { ...this.pageBounds }
  }

  onPageBoundsChanged(listener: BoundsListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}