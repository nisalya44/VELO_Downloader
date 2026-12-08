import { spawn, type ChildProcess } from 'node:child_process'
import { LineSplitter } from './ytdlp.ts'

export interface RunProcessOptions {
  executable: string
  args: string[]
  env: NodeJS.ProcessEnv
  signal?: AbortSignal
  onStdoutLine?: (line: string) => void
  onStderrLine?: (line: string) => void
  /** Maximum stdout text kept in memory when collectStdout is true. */
  maxStdoutBytes?: number
  collectStdout?: boolean
}

export interface RunProcessResult {
  exitCode: number | null
  signalCode: NodeJS.Signals | null
  aborted: boolean
  stdout: string
  /** The last lines of stderr, kept for error messages. */
  stderrTail: string
}

const STDERR_TAIL_LINES = 60
const DEFAULT_MAX_STDOUT_BYTES = 64 * 1024 * 1024
const FORCE_KILL_AFTER_MS = 4000

/** Stops a process and everything it started (ffmpeg, the JS runtime). */
export function killProcessTree(child: ChildProcess): void {
  const pid = child.pid
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return

  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore'
    })
    killer.on('error', () => {
      child.kill()
    })
    return
  }

  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    child.kill('SIGTERM')
  }
  const timer = setTimeout(() => {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      child.kill('SIGKILL')
    }
  }, FORCE_KILL_AFTER_MS)
  timer.unref()
  child.once('close', () => clearTimeout(timer))
}

/**
 * Runs an executable without a shell. Resolves when the process has fully closed.
 * Aborting the signal kills the whole process tree and resolves with aborted = true.
 */
export function runProcess(options: RunProcessOptions): Promise<RunProcessResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      resolve({ exitCode: null, signalCode: null, aborted: true, stdout: '', stderrTail: '' })
      return
    }

    const child = spawn(options.executable, options.args, {
      env: options.env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const maxStdout = options.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES
    const stdoutChunks: string[] = []
    let stdoutBytes = 0
    let stdoutOverflow = false
    const stderrLines: string[] = []
    const stdoutSplitter = new LineSplitter()
    const stderrSplitter = new LineSplitter()
    let aborted = false

    const onAbort = (): void => {
      aborted = true
      killProcessTree(child)
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    const handleStderr = (line: string): void => {
      stderrLines.push(line)
      if (stderrLines.length > STDERR_TAIL_LINES) stderrLines.shift()
      options.onStderrLine?.(line)
    }

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')

    child.stdout.on('data', (chunk: string) => {
      if (options.collectStdout) {
        stdoutBytes += Buffer.byteLength(chunk)
        if (stdoutBytes > maxStdout) {
          stdoutOverflow = true
          killProcessTree(child)
        } else {
          stdoutChunks.push(chunk)
        }
      }
      if (options.onStdoutLine) {
        for (const line of stdoutSplitter.push(chunk)) options.onStdoutLine(line)
      }
    })
    child.stderr.on('data', (chunk: string) => {
      for (const line of stderrSplitter.push(chunk)) handleStderr(line)
    })

    child.on('error', (error) => {
      options.signal?.removeEventListener('abort', onAbort)
      reject(error)
    })

    child.on('close', (exitCode, signalCode) => {
      options.signal?.removeEventListener('abort', onAbort)
      if (options.onStdoutLine) for (const line of stdoutSplitter.flush()) options.onStdoutLine(line)
      for (const line of stderrSplitter.flush()) handleStderr(line)
      if (stdoutOverflow) {
        reject(new Error('The extraction engine returned more data than VELO can safely read.'))
        return
      }
      resolve({
        exitCode,
        signalCode,
        aborted,
        stdout: stdoutChunks.join(''),
        stderrTail: stderrLines.join('\n')
      })
    })
  })
}
