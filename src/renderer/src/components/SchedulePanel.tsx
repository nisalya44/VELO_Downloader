import { useEffect, useState } from 'react'
import { DEFAULT_SCHEDULE_WINDOW, validateWindow } from '@shared/schedule'
import { describeWhen } from '../lib/scheduleFormat'
import { useScheduleStore } from '../stores/scheduleStore'
import { useUiStore } from '../stores/uiStore'
import { ClockIcon } from './ui/Icons'
import { Badge, Card, Switch, fieldClass } from './ui/primitives'

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'The schedule could not be saved.'
}

/**
 * The daily download window. Inside it downloads run; when it ends everything pauses by itself, and when it
 * starts again the downloads it paused continue. The main process enforces it, so it keeps working
 * even if this page is not open.
 */
export function SchedulePanel() {
  const schedule = useScheduleStore((state) => state.state)
  const showNotice = useUiStore((state) => state.showNotice)
  const saved = schedule?.config ?? DEFAULT_SCHEDULE_WINDOW
  const [startTime, setStartTime] = useState(saved.startTime)
  const [endTime, setEndTime] = useState(saved.endTime)
  const [busy, setBusy] = useState(false)

  // Follow the saved times whenever they change (first load, or a change made elsewhere).
  useEffect(() => {
    setStartTime(saved.startTime)
    setEndTime(saved.endTime)
  }, [saved.startTime, saved.endTime])

  const dirty = startTime !== saved.startTime || endTime !== saved.endTime
  const problem = validateWindow({ enabled: true, startTime, endTime })

  const apply = async (enabled: boolean): Promise<void> => {
    if (enabled && problem !== null) {
      showNotice(problem)
      return
    }
    setBusy(true)
    try {
      const next = await window.velo.schedule.setWindow({ enabled, startTime, endTime })
      if (!enabled) showNotice('Schedule switched off. Downloads run whenever you start them.')
      else if (!next.windowOpen) showNotice('Schedule saved. It is outside the window now, so downloads are paused.')
      else showNotice('Schedule saved.')
    } catch (error) {
      showNotice(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  const now = Date.now()
  const nextChange = schedule?.nextChangeAt ?? null
  const heldCount = schedule?.pausedByWindow.length ?? 0

  let status: { tone: 'neutral' | 'success' | 'warning'; badge: string; text: string }
  if (schedule === null) {
    status = { tone: 'neutral', badge: 'Loading', text: 'Loading the schedule...' }
  } else if (!saved.enabled) {
    status = {
      tone: 'neutral',
      badge: 'Off',
      text: 'Downloads run whenever you start them. Switch the schedule on to limit them to a time window.'
    }
  } else if (schedule.windowOpen) {
    status = {
      tone: 'success',
      badge: 'Downloading allowed',
      text:
        nextChange === null
          ? 'Downloads may run now.'
          : `Downloads may run now. Everything pauses automatically at ${saved.endTime} (${describeWhen(nextChange, now)}).`
    }
  } else {
    status = {
      tone: 'warning',
      badge: 'Paused by schedule',
      text:
        nextChange === null
          ? 'Downloads are paused until the window opens.'
          : `Outside the window: running downloads are paused and new ones wait. They continue at ${saved.startTime} (${describeWhen(nextChange, now)}).`
    }
  }

  return (
    <Card className="space-y-3 px-4 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-velo-text">
            <ClockIcon size={16} className="text-velo-muted" />
            Download schedule
          </h2>
          <p className="mt-0.5 text-xs text-velo-muted">
            Only download between a start and an end time, every day. At the end time everything pauses by itself.
          </p>
        </div>
        <Switch
          checked={saved.enabled}
          label="Only download during the scheduled window"
          onChange={(next) => {
            if (!busy && schedule !== null) void apply(next)
          }}
        />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs text-velo-muted">
          <span className="block">Start time</span>
          <input
            type="time"
            value={startTime}
            disabled={busy}
            onChange={(event) => setStartTime(event.target.value)}
            className={`${fieldClass} [color-scheme:dark]`}
          />
        </label>
        <label className="space-y-1 text-xs text-velo-muted">
          <span className="block">End time</span>
          <input
            type="time"
            value={endTime}
            disabled={busy}
            onChange={(event) => setEndTime(event.target.value)}
            className={`${fieldClass} [color-scheme:dark]`}
          />
        </label>
        {saved.enabled && dirty ? (
          <button
            type="button"
            disabled={busy || problem !== null}
            onClick={() => void apply(true)}
            className="app-no-drag inline-flex h-9 items-center rounded-lg border border-velo-accent/50 bg-velo-accent/10 px-4 text-xs font-medium text-velo-text transition-colors hover:bg-velo-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Save times
          </button>
        ) : null}
      </div>

      {problem !== null && (dirty || saved.enabled) ? <p className="text-xs text-velo-danger">{problem}</p> : null}

      <div className="flex flex-wrap items-center gap-2.5 text-xs text-velo-muted">
        <Badge tone={status.tone}>{status.badge}</Badge>
        <span className="min-w-0 flex-1">{status.text}</span>
      </div>

      {saved.enabled && heldCount > 0 ? (
        <p className="text-xs text-velo-muted">
          {heldCount === 1 ? '1 download is' : `${heldCount} downloads are`} paused by the schedule and will continue
          when the window opens.
        </p>
      ) : null}

      <p className="text-[11px] leading-relaxed text-velo-muted">
        A window that ends earlier than it starts runs overnight (22:00 to 06:00 is open through the night). Downloads
        you paused yourself stay paused. VELO must be open, and the computer awake, for downloads to run.
      </p>
    </Card>
  )
}
