import { TitleBar } from './components/TitleBar'
import { PageSlot } from './components/PageSlot'
import { DiagnosticsPanel } from './components/DiagnosticsPanel'

export default function App() {
  return (
    <div className="flex h-full flex-col bg-velo-bg">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <PageSlot />
        <aside className="w-[400px] shrink-0 overflow-y-auto border-l border-velo-border bg-velo-surface">
          <DiagnosticsPanel />
        </aside>
      </div>
    </div>
  )
}