/**
 * Runs cleanup tasks when VELO quits.
 * Critical tasks run first and must finish before ordinary cleanup.
 * Ordinary tasks have bounded timeouts.
 */
export type ShutdownTask = () => void | Promise<void>

interface RegisteredShutdownTask {
  name: string
  task: ShutdownTask
  critical: boolean
}

export interface ShutdownReport {
  completed: string[]
  failed: Array<{ name: string; message: string }>
  timedOut: string[]
  criticalFailed: string[]
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class ShutdownCoordinator {
  private readonly tasks: RegisteredShutdownTask[] = []
  private readonly completedCriticalTasks = new Set<RegisteredShutdownTask>()
  private pending: Promise<ShutdownReport> | null = null

  register(name: string, task: ShutdownTask): void {
    this.addTask(name, task, false)
  }

  registerCritical(name: string, task: ShutdownTask): void {
    this.addTask(name, task, true)
  }

  private addTask(
    name: string,
    task: ShutdownTask,
    critical: boolean
  ): void {
    if (this.pending !== null) {
      throw new Error('Cannot register shutdown tasks after shutdown has started')
    }

    if (!name.trim() || this.tasks.some((entry) => entry.name === name)) {
      throw new Error(`Invalid or duplicate shutdown task name: ${name}`)
    }

    this.tasks.push({ name, task, critical })
  }

  /** Concurrent calls share one execution; critical failures permit retry. */
  run(timeoutMs = 4000): Promise<ShutdownReport> {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0) {
      return Promise.reject(new Error('Invalid shutdown timeout'))
    }

    if (this.pending === null) {
      const execution = this.execute(timeoutMs)
      this.pending = execution

      void execution.then(
        (report) => {
          if (
            report.criticalFailed.length > 0 &&
            this.pending === execution
          ) {
            this.pending = null
          }
        },
        () => {
          if (this.pending === execution) this.pending = null
        }
      )
    }

    return this.pending
  }

  private async execute(timeoutMs: number): Promise<ShutdownReport> {
    const report: ShutdownReport = {
      completed: [],
      failed: [],
      timedOut: [],
      criticalFailed: []
    }

    // Critical operations always run first, irrespective of registration order.
    for (const entry of this.tasks) {
      if (!entry.critical) continue

      if (this.completedCriticalTasks.has(entry)) {
        report.completed.push(entry.name)
        continue
      }

      try {
        await Promise.resolve().then(entry.task)
        this.completedCriticalTasks.add(entry)
        report.completed.push(entry.name)
      } catch (error) {
        report.failed.push({
          name: entry.name,
          message: errorMessage(error)
        })
        report.criticalFailed.push(entry.name)

        // Keep ordinary resources intact until critical storage work succeeds.
        return report
      }
    }

    // Best-effort cleanup is performed after all critical tasks succeed.
    for (const entry of this.tasks) {
      if (entry.critical) continue

      let timer: ReturnType<typeof setTimeout> | undefined

      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs)
      })

      try {
        const outcome = await Promise.race([
          Promise.resolve()
            .then(entry.task)
            .then(() => 'done' as const),
          timeout
        ])

        if (outcome === 'timeout') {
          report.timedOut.push(entry.name)
        } else {
          report.completed.push(entry.name)
        }
      } catch (error) {
        report.failed.push({
          name: entry.name,
          message: errorMessage(error)
        })
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    }

    return report
  }
}
