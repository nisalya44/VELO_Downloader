import { existsSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'

/**
 * Locates the external tools the extraction engine needs.
 * Pure of Electron imports so it can be unit-tested with plain Node.
 */

export type JsRuntimeKind = 'deno' | 'node' | 'electron-node'

export interface ResolvedJsRuntime {
  kind: JsRuntimeKind
  path: string
}

export interface ResolvedExtractor {
  ytDlpPath: string | null
  ffmpegPath: string | null
  jsRuntime: ResolvedJsRuntime | null
}

export interface ResolveExtractorOptions {
  /** Folder that ships with VELO (resources/bin in development, <resources>/bin when packaged). */
  binDir: string | null
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  /** process.execPath of the running Electron app. Used as a last-resort Node runtime. */
  electronExecPath?: string | null
  isFile?: (path: string) => boolean
}

function defaultIsFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile()
  } catch {
    return false
  }
}

function exeName(name: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? `${name}.exe` : name
}

function findOnPath(
  name: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  isFile: (path: string) => boolean
): string | null {
  const pathValue = env.PATH ?? env.Path ?? ''
  for (const directory of pathValue.split(delimiter)) {
    if (directory.trim() === '') continue
    const candidate = join(directory, exeName(name, platform))
    if (isFile(candidate)) return candidate
  }
  return null
}

function findTool(
  name: string,
  overrideVariable: string | null,
  options: Required<Pick<ResolveExtractorOptions, 'platform' | 'env' | 'isFile'>> & { binDir: string | null }
): string | null {
  if (overrideVariable !== null) {
    const override = options.env[overrideVariable]
    if (override && options.isFile(override)) return override
  }
  if (options.binDir !== null) {
    const bundled = join(options.binDir, exeName(name, options.platform))
    if (options.isFile(bundled)) return bundled
  }
  return findOnPath(name, options.platform, options.env, options.isFile)
}

/**
 * Resolution order for every tool: an explicit VELO_* environment variable, the folder
 * that ships with VELO, then the system PATH.
 *
 * JavaScript runtime (needed by yt-dlp to solve YouTube's player challenges), best first:
 * Deno (yt-dlp's default and recommended runtime), Node.js, then VELO's own Electron
 * binary running in Node mode. The last one means a clean install works without
 * anything extra, as long as Electron's runAsNode fuse is left enabled.
 */
export function resolveExtractor(options: ResolveExtractorOptions): ResolvedExtractor {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const isFile = options.isFile ?? defaultIsFile
  const shared = { platform, env, isFile, binDir: options.binDir }

  const ytDlpPath = findTool('yt-dlp', 'VELO_YTDLP_PATH', shared)
  const ffmpegPath = findTool('ffmpeg', 'VELO_FFMPEG_PATH', shared)

  let jsRuntime: ResolvedJsRuntime | null = null
  const deno = findTool('deno', 'VELO_DENO_PATH', shared)
  if (deno !== null) {
    jsRuntime = { kind: 'deno', path: deno }
  } else {
    const node = findOnPath('node', platform, env, isFile)
    if (node !== null) {
      jsRuntime = { kind: 'node', path: node }
    } else if (options.electronExecPath && isFile(options.electronExecPath)) {
      jsRuntime = { kind: 'electron-node', path: options.electronExecPath }
    }
  }

  return { ytDlpPath, ffmpegPath, jsRuntime }
}

/** yt-dlp arguments that enable the chosen JavaScript runtime. */
export function jsRuntimeArguments(runtime: ResolvedJsRuntime | null): string[] {
  if (runtime === null) return []
  const name = runtime.kind === 'deno' ? 'deno' : 'node'
  return ['--js-runtimes', `${name}:${runtime.path}`]
}

/** Environment for yt-dlp child processes. Forces UTF-8 output and enables Electron's Node mode when needed. */
export function extractorEnvironment(
  runtime: ResolvedJsRuntime | null,
  base: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...base,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1'
  }
  if (runtime?.kind === 'electron-node') env.ELECTRON_RUN_AS_NODE = '1'
  return env
}

export function describeJsRuntime(runtime: ResolvedJsRuntime | null): string | null {
  if (runtime === null) return null
  switch (runtime.kind) {
    case 'deno':
      return 'Deno'
    case 'node':
      return 'Node.js'
    case 'electron-node':
      return 'VELO built-in Node.js'
  }
}
