import { useEffect, useState } from 'react'
import { useUiStore } from '../stores/uiStore'

/**
 * Inline notification for the persistent bottom bar.
 * It deliberately has no fixed positioning or z-index because native website
 * views are layered above the renderer DOM.
 */
export function Notice() {
  const notice = useUiStore((state) => state.notice)
  const clearNotice = useUiStore((state) => state.clearNotice)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!notice) {
      setVisible(false)
      return
    }

    const frame = requestAnimationFrame(() => setVisible(true))
    const timer = window.setTimeout(() => clearNotice(notice.id), 3500)

    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [notice, clearNotice])

  if (!notice) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className={`min-w-0 flex-1 max-h-10 overflow-hidden break-words text-xs leading-4 text-velo-text line-clamp-2 transition-opacity duration-200 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {notice.text}
    </div>
  )
}