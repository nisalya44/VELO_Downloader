import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { HistoryStore } from '../src/main/history/HistoryStore.ts'
import { createDownloadRecorder, historyUrl, recordVisit } from '../src/main/history/historyEvents.ts'
import type { DownloadItemView } from '../src/shared/downloads.ts'

async function withFile(run: (file: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'velo-history-'))
  try {
    await run(join(directory, 'history.json'))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('history is saved, can be removed and cleared, and survives a restart', () =>
  withFile(async (file) => {
    const history = new HistoryStore(file)
    recordVisit(history, 'https://example.com/a')
    recordVisit(history, 'https://example.com/a')
    history.retitle('https://example.com/a', 'Page A')
    recordVisit(history, 'https://www.google.com/search?q=lofi+music')
    recordVisit(history, 'file:///C:/private.txt')
    await history.flush()

    const again = new HistoryStore(file)
    assert.deepEqual(again.list().map((e) => [e.type, e.title]), [['search', 'lofi music'], ['visit', 'Page A']])
    again.clear('search')
    again.remove(again.list()[0]!.id)
    assert.deepEqual(again.list(), [])
    await again.flush()
  }))

test('sign-in secrets are not written to history', () => {
  assert.equal(
    historyUrl('https://user:pw@example.com/cb?code=abc&access_token=x&v=1#id_token=y'),
    'https://example.com/cb?v=1'
  )
})

test('a damaged history file does not stop VELO', () =>
  withFile(async (file) => {
    await writeFile(file, '{ broken')
    assert.deepEqual(new HistoryStore(file).list(), [])
  }))

test('download changes are recorded once, and old downloads are not repeated', () =>
  withFile(async (file) => {
    const history = new HistoryStore(file)
    const item = (id: string, status: string) =>
      ({ id, status, fileName: `${id}.mp4`, location: null }) as DownloadItemView
    const record = createDownloadRecorder(history, [item('old', 'completed')])
    record([item('old', 'completed'), item('new', 'queued')])
    record([item('old', 'completed'), item('new', 'completed')])
    record([item('new', 'completed')])
    assert.deepEqual(history.list().map((e) => `${e.title}: ${e.detail}`).reverse(), [
      'Download added: new.mp4',
      'Download completed: new.mp4',
      'Removed from download list: old.mp4'
    ])
    await history.flush()
  }))
