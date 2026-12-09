import type { DatabaseSync } from 'node:sqlite'

export const DOWNLOAD_DATABASE_VERSION = 3

/**
 * Applies forward-only SQLite schema migrations.
 * Never downgrades or silently replaces a newer database.
 */
export function migrateDownloadDatabase(database: DatabaseSync): void {
  const versionRow = database
    .prepare('PRAGMA user_version')
    .get() as { user_version?: number } | undefined

  const currentVersion = Number(versionRow?.user_version ?? 0)

  if (!Number.isSafeInteger(currentVersion) || currentVersion < 0) {
    throw new Error('Invalid download database schema version')
  }

  if (currentVersion > DOWNLOAD_DATABASE_VERSION) {
    throw new Error(
      `Download database version ${currentVersion} is newer than supported version ${DOWNLOAD_DATABASE_VERSION}`
    )
  }

  if (currentVersion === DOWNLOAD_DATABASE_VERSION) return

  database.exec('BEGIN IMMEDIATE')

  try {
    if (currentVersion < 1) {
      database.exec(`
        CREATE TABLE downloads (
          id TEXT PRIMARY KEY NOT NULL,
          source_url_encrypted TEXT NOT NULL,
          file_name TEXT NOT NULL,
          file_path TEXT,
          partial_path TEXT,
          thumbnail_url TEXT,
          resolution TEXT,
          container TEXT,
          total_bytes INTEGER CHECK (total_bytes IS NULL OR total_bytes >= 0),
          received_bytes INTEGER NOT NULL CHECK (received_bytes >= 0),
          etag TEXT,
          last_modified TEXT,
          accept_ranges INTEGER CHECK (
            accept_ranges IS NULL OR accept_ranges IN (0, 1)
          ),
          status TEXT NOT NULL CHECK (
            status IN (
              'queued',
              'downloading',
              'paused',
              'merging',
              'completed',
              'failed',
              'cancelled'
            )
          ),
          error_message TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          completed_at INTEGER
        );

        CREATE INDEX downloads_created_at_idx
          ON downloads(created_at DESC);

        CREATE INDEX downloads_status_idx
          ON downloads(status);
      `)
    }

    if (currentVersion < 2) {
      // The separate steps of a download (video, captions, thumbnail) as a small JSON list.
      // Older rows simply have none, and their cards look the same as before.
      database.exec('ALTER TABLE downloads ADD COLUMN stages_json TEXT')
    }

    if (currentVersion < 3) {
      // The group folder a download belongs to. Older rows have none and stay where they are.
      database.exec('ALTER TABLE downloads ADD COLUMN folder_name TEXT')
    }

    database.exec(`PRAGMA user_version = ${DOWNLOAD_DATABASE_VERSION}`)
    database.exec('COMMIT')
  } catch (error) {
    try {
      database.exec('ROLLBACK')
    } catch {
      // Preserve the original migration error.
    }

    throw error
  }
}
