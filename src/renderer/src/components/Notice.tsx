import { useEffect, useState } from 'react'
import { useUiStore } from '../stores/uiStore'

/** Short-lived message at the bottom of the window. Auto-dismisses after a few seconds. */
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
      className={`pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-velo-border bg-velo-card px-4 py-2.5 text-sm text-velo-text shadow-lg transition-all duration-200 ${
        visible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
      }`}
    >
      {notice.text}
    </div>
  )
}