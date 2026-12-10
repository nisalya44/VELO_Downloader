import type { DownloadItemView, DownloadStatus } from '../../shared/downloads.ts'
import type { HistoryStore } from './HistoryStore.ts'

/** Query and fragment names that can carry a sign-in secret. They are never written to history. */
const SECRET_PARAM = /token|passw|secret|session|signature|auth|credential|api[-_]?key|^(code|sig|key)$/i

/** The address as it is safe to keep, or null for anything that is not a web page. */
export function historyUrl(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  url.username = ''
  url.password = ''
  for (const name of [...url.searchParams.keys()]) {
    if (SECRET_PARAM.test(name)) url.searchParams.delete(name)
  }
  if (/(token|code|secret|passw)[^=&]*=/i.test(url.hash)) url.hash = ''
  return url.href
}

/** The words searched for, when the address is a search results page. */
export function searchTermOf(address: string): string | null {
  const url = new URL(address)
  const host = url.hostname.replace(/^(www|m)\./, '')
  let name: string | null = null
  if (/^google\.[a-z.]+$/.test(host) && url.pathname === '/search') name = 'q'
  else if (host === 'bing.com' && url.pathname === '/search') name = 'q'
  else if (host === 'duckduckgo.com') name = 'q'
  else if (host === 'youtube.com' && url.pathname === '/results') name = 'search_query'
  else if (host === 'search.yahoo.com') name = 'p'
  const term = name === null ? null : url.searchParams.get(name)?.trim()
  return term ? term : null
}

export function recordVisit(history: HistoryStore, raw: string): void {
  const url = historyUrl(raw)
  if (url === null) return
  const term = searchTermOf(url)
  if (term !== null) history.add('search', term, url, url)
  else history.add('visit', url, url, url)
}

const STATUS_TITLES: Partial<Record<DownloadStatus, string>> = {
  completed: 'Download completed',
  failed: 'Download failed',
  cancelled: 'Download cancelled'
}

/**
 * Turns successive download lists into history entries. Downloads already present when VELO
 * starts are not reported again. Source addresses are private and never reach history.
 */
export function createDownloadRecorder(
  history: HistoryStore,
  initial: readonly DownloadItemView[]
): (items: readonly DownloadItemView[]) => void {
  let known = new Map(initial.map((item) => [item.id, item]))
  return (items) => {
    const next = new Map(items.map((item) => [item.id, item]))
    for (const item of items) {
      const before = known.get(item.id)
      if (!before) history.add('download', 'Download added', item.fileName)
      const title = STATUS_TITLES[item.status]
      if (title && before?.status !== item.status) {
        history.add('download', title, item.location === null ? item.fileName : `${item.fileName} in ${item.location}`)
      }
    }
    for (const [id, item] of known) {
      if (!next.has(id)) history.add('download', 'Removed from download list', item.fileName)
    }
    known = next
  }
}
