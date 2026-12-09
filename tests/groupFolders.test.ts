import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { DownloadFileManager } from '../src/main/downloads/DownloadFileManager.ts'
import type { DownloadRecord } from '../src/main/downloads/DownloadTypes.ts'
import { groupIntoFolder } from '../src/main/downloads/groupIntoFolder.ts'

async function withManager(run: (manager: DownloadFileManager, root: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'velo-group-'))
  try {
    const manager = new DownloadFileManager(directory)
    await run(manager, await manager.getDirectory())
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('a group folder takes the title, safely, and is never reused', () =>
  withManager(async (manager) => {
    assert.equal(await manager.createFolder('Mix - A/B: "C"?'), 'Mix - A_B_ _C__')
    assert.equal(await manager.createFolder('Chill'), 'Chill')
    assert.equal(await manager.createFolder('Chill'), 'Chill (1)')
    assert.equal((await manager.createFolder('x'.repeat(300))).length, 60)
    assert.equal(await manager.createFolder('..'), 'download')
  }))

test('a file is saved and finished inside its folder, with a short enough path', () =>
  withManager(async (manager, root) => {
    const folder = await manager.createFolder('y'.repeat(100))
    const paths = await manager.prepare(`${'z'.repeat(200)}.mp4`, undefined, folder)
    assert.equal(dirname(paths.filePath), join(root, folder))
    assert.ok(folder.length + 1 + basename(paths.filePath).length <= 180)
    await writeFile(paths.partialPath, 'data')
    const work = await manager.prepareWorkDirectory(paths.partialPath)
    assert.equal(dirname(work), root)
    await manager.removeWorkDirectory(paths.partialPath)
    const saved = await manager.finalize(paths.partialPath, paths.filePath)
    assert.equal(await manager.resolveManagedFile(saved), saved)
    assert.deepEqual(await readdir(join(root, folder)), [basename(saved)])
  }))

test('a deleted folder is made again when its download resumes', () =>
  withManager(async (manager, root) => {
    const paths = await manager.prepare('a.mp3', undefined, 'List')
    await rm(join(root, 'List'), { recursive: true })
    assert.deepEqual(await manager.prepare('a.mp3', paths, 'List'), paths)
  }))

test('paths outside the folders VELO manages are refused', () =>
  withManager(async (manager, root) => {
    await assert.rejects(manager.resolveManagedFile(join(root, 'a', 'b', 'c.mp4')))
    await assert.rejects(manager.resolveManagedFile(join(root, '..', 'c.mp4')))
    await symlink(tmpdir(), join(root, 'link'), 'junction')
    await assert.rejects(manager.resolveManagedFile(join(root, 'link', 'c.mp4')))
  }))

test('grouped records share one folder and lone records are untouched', () =>
  withManager(async (manager) => {
    const lone = [{ id: '1' } as DownloadRecord]
    assert.equal(await groupIntoFolder(lone, manager), lone)
    const grouped = await groupIntoFolder(
      [{ id: '1', folder: 'My: List' }, { id: '2', folder: 'My: List' }] as DownloadRecord[],
      manager
    )
    assert.deepEqual(grouped.map((record) => record.folder), ['My_ List', 'My_ List'])
  }))
