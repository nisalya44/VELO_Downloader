/**
 * Runs cleanup tasks when VELO quits. Tasks run one after another in registration order,
 * each with its own time limit, and a failing task never stops the others.
 * Phase 5 registers the download manager's checkpoint flush here.
 */
export type ShutdownTask = () => void | Promise<void>

export interface ShutdownReport {
  completed: string[]
  failed: Array<{ name: string; message: string }>
  timedOut: string[]
}

export class ShutdownCoordinator {
  private readonly tasks: Array<{ name: string; task: ShutdownTask }> = []
  private pending: Promise<ShutdownReport> | null = null

  register(name: string, task: ShutdownTask): void {
    if (this.pending !== null) throw new Error('Cannot register shutdown tasks after shutdown has started')
    this.tasks.push({ name, task })
  }

  /** Starts shutdown once; later calls return the same result. */
  run(timeoutMs = 4000): Promise<ShutdownReport> {
    if (this.pending === null) this.pending = this.execute(timeoutMs)
    return this.pending
  }

  private async execute(timeoutMs: number): Promise<ShutdownReport> {
    const report: ShutdownReport = { completed: [], failed: [], timedOut: [] }
    for (const { name, task } of this.tasks) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs)
      })
      try {
        const outcome = await Promise.race([
          Promise.resolve()
            .then(task)
            .then(() => 'done' as const),
          timeout
        ])
        if (outcome === 'timeout') report.timedOut.push(name)
        else report.completed.push(name)
      } catch (error) {
        report.failed.push({ name, message: error instanceof Error ? error.message : String(error) })
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    }
    return report
  }
}