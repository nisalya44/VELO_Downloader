import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { DownloadLocation } from '../src/main/downloads/DownloadLocation.ts'
import { toDownloadItemView, type DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import { downloadKind } from '../src/shared/downloads.ts'

async function withBase(run: (base: string, open: (busy?: boolean) => DownloadLocation) => Promise<void>): Promise<void> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'velo-location-')))
  const open = (busy = false): DownloadLocation =>
    new DownloadLocation({ file: join(base, 'location.json'), defaultDirectory: join(base, 'default'), isBusy: () => busy })
  try {
    await run(base, open)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
}

test('a chosen folder is used, remembered, and old files stay usable', () =>
  withBase(async (base, open) => {
    const first = open()
    const old = await first.fileManager.prepare('old.mp4')
    await writeFile(old.partialPath, 'x')
    assert.deepEqual(await first.change(join(base, 'chosen')), { path: join(base, 'chosen', 'VELO_Downloads'), isDefault: false })

    const restarted = open()
    assert.deepEqual(restarted.view, { path: join(base, 'chosen', 'VELO_Downloads'), isDefault: false })
    const fresh = await restarted.fileManager.prepare('new.mp4')
    assert.equal(dirname(fresh.filePath), join(base, 'chosen', 'VELO_Downloads'))
    const finished = await restarted.fileManager.finalize(old.partialPath, old.filePath)
    assert.equal(await restarted.fileManager.resolveManagedFile(finished), old.filePath)
    // A replacement name for an older job stays beside that job.
    const renamed = await restarted.fileManager.prepare('other.webm', undefined, undefined, old.filePath)
    assert.equal(dirname(renamed.filePath), join(base, 'default', 'VELO_Downloads'))

    assert.deepEqual(await restarted.change(null), { path: join(base, 'default', 'VELO_Downloads'), isDefault: true })
    await restarted.fileManager.resolveManagedFile(fresh.filePath)
    await assert.rejects(restarted.fileManager.resolveManagedFile(join(base, 'elsewhere', 'a', 'b.mp4')))
  }))

test('the folder cannot change while downloads are waiting or running', () =>
  withBase(async (base, open) => {
    const location = open(true)
    await assert.rejects(location.change(join(base, 'chosen')), /before changing/)
    assert.equal(location.view.isDefault, true)
  }))

test('cards are told the type, folder and location', () => {
  assert.equal(downloadKind('m4a', 'a.m4a'), 'audio')
  assert.equal(downloadKind('jpg', 'a.jpg'), 'image')
  assert.equal(downloadKind('srt', 'a.srt'), 'captions')
  assert.equal(downloadKind(null, 'a.mp4'), 'video')
  const view = toDownloadItemView({ fileName: 'a.mp3', container: 'mp3', filePath: join('/x', 'My Mix', 'a.mp3'), status: 'completed' } as DownloadRecord)
  assert.deepEqual([view.kind, view.folderName, view.location], ['audio', 'My Mix', join('/x', 'My Mix')])
})

test('VELO_Downloads is not nested, is remade if deleted, and older files stay usable', () =>
  withBase(async (base) => {
    const legacy = join(base, 'legacy')
    await mkdir(legacy)
    const location = new DownloadLocation({
      file: join(base, 'location.json'),
      defaultDirectory: join(base, 'default'),
      legacyDirectories: [legacy],
      isBusy: () => false
    })
    await location.fileManager.resolveManagedFile(join(legacy, 'old.mp4'))

    const chosen = join(base, 'x', 'VELO_Downloads')
    assert.equal((await location.change(chosen)).path, chosen)
    await rm(chosen, { recursive: true })
    assert.equal(dirname((await location.fileManager.prepare('a.mp4')).filePath), chosen)
  }))
