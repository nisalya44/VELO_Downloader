import { readFileSync } from 'node:fs'

export interface GoogleOAuthConfig {
  clientId: string
  /** Google issues one for Desktop-app clients. It is not confidential for installed apps. */
  clientSecret: string | null
}

const CLIENT_ID_PATTERN = /^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/
const MAX_SECRET_LENGTH = 200

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/** Accepts a client ID and optional secret; anything that does not look like a real Google client ID is refused. */
export function makeGoogleOAuthConfig(clientId: unknown, clientSecret: unknown): GoogleOAuthConfig | null {
  const id = text(clientId)
  if (id === null || !CLIENT_ID_PATTERN.test(id)) return null
  const secret = text(clientSecret)
  return { clientId: id, clientSecret: secret !== null && secret.length <= MAX_SECRET_LENGTH ? secret : null }
}

/**
 * Reads either VELO's own { "clientId", "clientSecret" } file or the JSON Google lets you download
 * for a Desktop-app client ({ "installed": { "client_id", "client_secret", ... } }).
 */
export function parseGoogleOAuthConfig(raw: unknown): GoogleOAuthConfig | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>

  const installed = record['installed']
  if (typeof installed === 'object' && installed !== null) {
    const inner = installed as Record<string, unknown>
    return makeGoogleOAuthConfig(inner['client_id'], inner['client_secret'])
  }
  return makeGoogleOAuthConfig(record['clientId'], record['clientSecret'])
}

export interface LoadGoogleOAuthConfigOptions {
  env: Record<string, string | undefined>
  /** Checked in order; the first valid file wins. */
  files: readonly string[]
  readFile?: (path: string) => string
}

/** VELO_GOOGLE_CLIENT_ID / VELO_GOOGLE_CLIENT_SECRET first, then google-oauth.json. Null when nothing valid is set up. */
export function loadGoogleOAuthConfig(options: LoadGoogleOAuthConfigOptions): GoogleOAuthConfig | null {
  const fromEnv = makeGoogleOAuthConfig(options.env['VELO_GOOGLE_CLIENT_ID'], options.env['VELO_GOOGLE_CLIENT_SECRET'])
  if (fromEnv !== null) return fromEnv

  const read = options.readFile ?? ((path: string) => readFileSync(path, 'utf8'))
  for (const file of options.files) {
    try {
      const parsed = parseGoogleOAuthConfig(JSON.parse(read(file)))
      if (parsed !== null) return parsed
    } catch {
      // Missing or unreadable: try the next location.
    }
  }
  return null
}
