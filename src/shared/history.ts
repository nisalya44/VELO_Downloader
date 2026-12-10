export type HistoryType = 'visit' | 'search' | 'download' | 'activity'

export interface HistoryEntry {
  id: string
  type: HistoryType
  title: string
  /** A web address, a file location or a short note. */
  detail: string
  /** Set when the entry can be opened again in the browser. */
  url: string | null
  at: number
}

export interface HistoryApi {
  list(): Promise<HistoryEntry[]>
  remove(id: string): Promise<void>
  /** Clears one kind of entry, or everything. */
  clear(type: HistoryType | 'all'): Promise<void>
}
