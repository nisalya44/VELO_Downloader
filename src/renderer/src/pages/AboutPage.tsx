import { useEffect, useState, type ReactNode } from 'react'
import type { AppInfo } from '@shared/types'
import { ShieldIcon } from '../components/ui/Icons'
import { Badge, Card, PageHeader, PhaseBadge } from '../components/ui/primitives'
import { useUiStore } from '../stores/uiStore'

const BUILT_WITH = ['Electron', 'React', 'TypeScript', 'Tailwind CSS', 'Zustand', 'Vite'] as const

const STATUS: ReadonlyArray<{ name: string; phase: number | null }> = [
  { name: 'Application shell', phase: null },
  { name: 'Integrated browser', phase: 3 },
  { name: 'Media detection', phase: 4 },
  { name: 'Download engine', phase: 5 },
  { name: 'Saved settings and history', phase: 6 }
]

const COMPONENTS: ReadonlyArray<{ name: string; purpose: string; phase: number }> = [
  { name: 'yt-dlp', purpose: 'Finds media on supported websites', phase: 5 },
  { name: 'FFmpeg', purpose: 'Joins separate video and audio into one file', phase: 5 }
]

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 px-5 py-3">
      <p className="text-sm text-velo-muted">{label}</p>
      <div className="min-w-0 text-right text-sm text-velo-text select-text">{children}</div>
    </div>
  )
}

/**
 * About page. Runtime details come from the existing getAppInfo bridge.
 * Licence and copyright text is omitted until the project's licence is established.
 */
export function AboutPage() {
  const setView = useUiStore((state) => state.setView)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    window.velo
      .getAppInfo()
      .then((value) => {
        if (!cancelled) setInfo(value)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const pending = failed ? 'Unavailable' : 'Loading...'

  return (
    <div>
      <PageHeader title="About VELO" subtitle="Version, runtime and project status." />

      <div className="mx-auto max-w-3xl space-y-6 px-8 py-6">
        <Card className="flex items-center gap-5 p-6">
          <svg width="64" height="64" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
            <rect width="20" height="20" rx="6" fill="var(--color-velo-accent)" />
            <path d="M8 6.2v7.6a.6.6 0 0 0 .92.5l6-3.8a.6.6 0 0 0 0-1l-6-3.8A.6.6 0 0 0 8 6.2z" fill="#0a0a0f" />
          </svg>
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <h2 className="text-2xl font-semibold tracking-[0.2em] text-velo-text">VELO</h2>
              {info !== null ? <Badge tone="accent">Version {info.version}</Badge> : null}
            </div>
            <p className="mt-1.5 text-sm text-velo-muted">
              Desktop video browser and download manager under development.
            </p>
          </div>
        </Card>

        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-[11px] font-medium tracking-wider text-velo-muted uppercase">Runtime</h2>
            <button
              type="button"
              onClick={() => setView('diagnostics')}
              className="app-no-drag text-xs text-velo-accent-hover transition-colors hover:text-velo-text"
            >
              Open diagnostics
            </button>
          </div>
          <Card className="divide-y divide-velo-border">
            <Row label="Version">{info !== null ? info.version : pending}</Row>
            <Row label="Electron">{info !== null ? info.electron : pending}</Row>
            <Row label="Chromium">{info !== null ? info.chromium : pending}</Row>
            <Row label="Node.js">{info !== null ? info.node : pending}</Row>
            <Row label="V8">{info !== null ? info.v8 : pending}</Row>
            <Row label="Platform">{info !== null ? `${info.platform} ${info.arch}` : pending}</Row>
            <Row label="Build">{info !== null ? (info.isPackaged ? 'Packaged' : 'Development') : pending}</Row>
          </Card>
        </section>

        <section>
          <h2 className="mb-2.5 text-[11px] font-medium tracking-wider text-velo-muted uppercase">Project status</h2>
          <Card className="divide-y divide-velo-border">
            {STATUS.map((entry) => (
              <div key={entry.name} className="flex items-center justify-between gap-6 px-5 py-3">
                <p className="text-sm text-velo-text">{entry.name}</p>
                {entry.phase === null ? <Badge tone="success">Implemented</Badge> : <PhaseBadge phase={entry.phase} />}
              </div>
            ))}
          </Card>
        </section>

        <section>
          <h2 className="mb-2.5 text-[11px] font-medium tracking-wider text-velo-muted uppercase">
            Planned components (not bundled yet)
          </h2>
          <Card className="divide-y divide-velo-border">
            {COMPONENTS.map((component) => (
              <div key={component.name} className="flex items-center justify-between gap-6 px-5 py-3">
                <div className="min-w-0">
                  <p className="text-sm text-velo-text">{component.name}</p>
                  <p className="text-xs text-velo-muted">{component.purpose}</p>
                </div>
                <PhaseBadge phase={component.phase} />
              </div>
            ))}
          </Card>
        </section>

        <section>
          <h2 className="mb-2.5 text-[11px] font-medium tracking-wider text-velo-muted uppercase">Built with</h2>
          <div className="flex flex-wrap gap-2">
            {BUILT_WITH.map((name) => (
              <span key={name} className="rounded-lg border border-velo-border bg-velo-card px-3 py-1.5 text-xs text-velo-text">
                {name}
              </span>
            ))}
          </div>
        </section>

        <Card className="flex items-start gap-3 p-5">
          <ShieldIcon size={18} className="mt-0.5 shrink-0 text-velo-muted" />
          <div>
            <h2 className="text-sm font-semibold text-velo-text">Responsible use</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-velo-muted">
              VELO is intended for publicly accessible media. Future download features are designed not to bypass DRM,
              paywalls or login restrictions. You are responsible for making sure you have the right to download what you save.
            </p>
          </div>
        </Card>
      </div>
    </div>
  )
}