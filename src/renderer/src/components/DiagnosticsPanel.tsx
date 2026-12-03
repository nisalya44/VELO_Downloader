import { useCallback, useEffect, useState } from 'react'

type Status = 'pass' | 'fail'

interface CheckResult {
  id: string
  label: string
  status: Status
  detail: string
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function runChecks(): Promise<CheckResult[]> {
  const results: CheckResult[] = []
  const add = (id: string, label: string, ok: boolean, detail: string): void => {
    results.push({ id, label, status: ok ? 'pass' : 'fail', detail })
  }

  // 1. Preload bridge
  const hasBridge = typeof window.velo === 'object' && window.velo !== null
  add('bridge', 'Preload bridge exposed', hasBridge, hasBridge ? 'window.velo is available' : 'window.velo is missing - preload did not load')
  if (!hasBridge) return results

  // 2. IPC round trip
  try {
    const info = await window.velo.getAppInfo()
    add('ipc', 'IPC round-trip (invoke)', true, `${info.name} ${info.version} | Electron ${info.electron} | Chromium ${info.chromium} | Node ${info.node}`)
  } catch (error) {
    add('ipc', 'IPC round-trip (invoke)', false, String(error))
  }

  // 3. Node.js must not leak into the UI
  const leaked = ['require', 'process', 'module', 'Buffer'].filter((name) => Reflect.has(globalThis, name))
  add('isolation', 'Node.js not exposed to the UI', leaked.length === 0, leaked.length === 0 ? 'no require / process / Buffer in the page' : `leaked: ${leaked.join(', ')}`)

  // 4. webPreferences the main process actually applied
  try {
    const report = await window.velo.getSecurityReport()
    const ok = report.contextIsolation && !report.nodeIntegration && report.sandbox && report.webSecurity
    add('prefs', 'Secure webPreferences applied', ok, `contextIsolation=${report.contextIsolation} nodeIntegration=${report.nodeIntegration} sandbox=${report.sandbox} webSecurity=${report.webSecurity}`)
  } catch (error) {
    add('prefs', 'Secure webPreferences applied', false, String(error))
  }

  // 5. Content Security Policy
  const csp = document.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')?.content ?? ''
  const cspOk = csp.includes("default-src 'self'") && !csp.includes('__CSP_')
  add('csp', 'Content-Security-Policy present', cspOk, cspOk ? 'policy installed, placeholders resolved' : 'policy missing or placeholders unresolved')

  // 6. Tailwind theme pipeline
  const probe = document.createElement('div')
  probe.className = 'bg-velo-bg'
  document.body.appendChild(probe)
  const color = getComputedStyle(probe).backgroundColor
  probe.remove()
  add('theme', 'Tailwind theme compiled', color === 'rgb(10, 10, 15)', `bg-velo-bg resolves to ${color}`)

  // 7. Page-slot bounds: what the UI measured vs. what the main process stored
  try {
    await sleep(300)
    const el = document.getElementById('page-slot')
    if (!el) throw new Error('#page-slot not found')
    const rect = el.getBoundingClientRect()
    const mine = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
    const main = await window.velo.getPageBounds()
    const same = mine.x === main.x && mine.y === main.y && mine.width === main.width && mine.height === main.height
    add('layout', 'Page-slot bounds reach main process', same, `UI ${mine.width}x${mine.height} @ ${mine.x},${mine.y} | main ${main.width}x${main.height} @ ${main.x},${main.y}`)
  } catch (error) {
    add('layout', 'Page-slot bounds reach main process', false, String(error))
  }

  return results
}

export function DiagnosticsPanel() {
  const [results, setResults] = useState<CheckResult[]>([])
  const [running, setRunning] = useState(false)

  const run = useCallback(async () => {
    setRunning(true)
    try {
      setResults(await runChecks())
    } finally {
      setRunning(false)
    }
  }, [])

  useEffect(() => {
    void run()
  }, [run])

  const passed = results.filter((r) => r.status === 'pass').length

  return (
    <section className="p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-wide text-velo-text">Environment diagnostics</h2>
        <button
          type="button"
          onClick={() => void run()}
          disabled={running}
          className="app-no-drag rounded-md border border-velo-border bg-velo-card px-3 py-1 text-xs text-velo-text transition-colors hover:border-velo-accent disabled:opacity-50"
        >
          {running ? 'Running...' : 'Re-run'}
        </button>
      </div>

      <p className="mt-1 text-xs text-velo-muted">
        {results.length > 0 ? `${passed} of ${results.length} checks passed` : 'Running checks...'}
      </p>

      <ul className="mt-4 space-y-2">
        {results.map((r) => (
          <li key={r.id} className="rounded-lg border border-velo-border bg-velo-card p-3">
            <div className="flex items-center gap-2">
              <span className={r.status === 'pass' ? 'h-2 w-2 rounded-full bg-velo-success' : 'h-2 w-2 rounded-full bg-velo-danger'} />
              <span className="text-[13px] font-medium text-velo-text">{r.label}</span>
              <span className={r.status === 'pass' ? 'ml-auto text-[11px] text-velo-success' : 'ml-auto text-[11px] text-velo-danger'}>
                {r.status === 'pass' ? 'PASS' : 'FAIL'}
              </span>
            </div>
            <p className="mt-1.5 font-mono text-[11px] leading-snug break-words text-velo-muted select-text">{r.detail}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}