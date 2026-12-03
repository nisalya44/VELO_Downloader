import { realpathSync } from 'node:fs'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * Decides which URLs the privileged UI WebContents may ever show.
 * Uses parsed-URL origin comparison (dev server) and canonical filesystem
 * paths (built renderer). It never compares URL strings by prefix.
 */
export interface UiTrustPolicy {
  /** The one URL the UI view loads at startup. */
  readonly entryUrl: string
  isTrustedUrl(rawUrl: string): boolean
}

export interface UiTrustOptions {
  /** Dev server URL (ELECTRON_RENDERER_URL). Leave undefined to use the built renderer files. */
  devServerUrl?: string | undefined
  /** Directory holding the built renderer (out/renderer). */
  rendererDir: string
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

function tryParse(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

/** True when `target` is strictly inside `root` (both already canonical). */
function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  if (rel === '' || isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith('..' + sep)
}

function createDevPolicy(devServerUrl: string): UiTrustPolicy {
  const dev = tryParse(devServerUrl)
  if (
    dev === null ||
    dev.protocol !== 'http:' ||
    !LOOPBACK_HOSTS.has(dev.hostname) ||
    dev.username !== '' ||
    dev.password !== ''
  ) {
    throw new Error('Refusing to trust a renderer dev server that is not plain-http loopback')
  }
  return {
    entryUrl: dev.href,
    isTrustedUrl(rawUrl: string): boolean {
      const url = tryParse(rawUrl)
      return url !== null && url.origin === dev.origin && url.username === '' && url.password === ''
    }
  }
}

function createFilePolicy(rendererDir: string): UiTrustPolicy {
  let root: string
  let entry: string
  try {
    root = realpathSync(rendererDir)
    entry = realpathSync(join(root, 'index.html'))
  } catch {
    throw new Error(`Renderer build not found in ${rendererDir}. Run "npm.cmd run build" first.`)
  }
  return {
    entryUrl: pathToFileURL(entry).href,
    isTrustedUrl(rawUrl: string): boolean {
      const url = tryParse(rawUrl)
      if (url === null || url.protocol !== 'file:' || url.hostname !== '') return false
      let target: string
      try {
        target = realpathSync(fileURLToPath(url))
      } catch {
        return false
      }
      return extname(target).toLowerCase() === '.html' && isInside(root, target)
    }
  }
}

export function createUiTrustPolicy(options: UiTrustOptions): UiTrustPolicy {
  if (options.devServerUrl !== undefined && options.devServerUrl !== '') {
    return createDevPolicy(options.devServerUrl)
  }
  return createFilePolicy(options.rendererDir)
}