import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  DownloadFileManager,
  sanitizeDownloadFileName
} from '../src/main/downloads/DownloadFileManager.ts'

async function withTempDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'velo-download-files-'))
  try {
    await run(directory)
  } finally {
    await import('node:fs/promises').then(({ rm }) => rm(directory, { recursive: true, force: true }))
  }
}

test('sanitizes path separators, control characters and Windows reserved names', () => {
  assert.equal(sanitizeDownloadFileName('../private\\video?.mp4'), '.._private_video_.mp4')
  assert.equal(sanitizeDownloadFileName('CON.txt'), '_CON.txt')
  assert.equal(sanitizeDownloadFileName('   '), 'download')
  assert.equal(sanitizeDownloadFileName('trailing. '), 'trailing')
  assert.ok(sanitizeDownloadFileName('a'.repeat(240) + '.mp4').length <= 180)
})

test('prepares a unique final path and exclusively creates its .part file', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    const first = await manager.prepare('lecture.mp4')
    const second = await manager.prepare('lecture.mp4')

    assert.equal(first.filePath, path.join(directory, 'lecture.mp4'))
    assert.equal(first.partialPath, `${first.filePath}.part`)
    assert.equal(second.filePath, path.join(directory, 'lecture (1).mp4'))
    assert.equal(await manager.getPartialSize(first.partialPath), 0)
    assert.equal(await manager.getPartialSize(second.partialPath), 0)
  })
})

test('numbers duplicates (1), (2), (3) in order, whatever the extension', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    const names: string[] = []
    for (let index = 0; index < 4; index += 1) {
      const paths = await manager.prepare('Same Video.mp4')
      await writeFile(paths.partialPath, `copy ${index}`)
      names.push(path.basename(await manager.finalize(paths.partialPath, paths.filePath)))
    }
    assert.deepEqual(names, ['Same Video.mp4', 'Same Video (1).mp4', 'Same Video (2).mp4', 'Same Video (3).mp4'])
    for (const [index, name] of names.entries()) assert.equal(await readFile(path.join(directory, name), 'utf8'), `copy ${index}`)
  })
})

test('a name that is taken while a download runs becomes the next free number, never an overwrite', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    // Two downloads of the same video are queued at once, so both are given "Clip.mp4" in their records
    // only if the first has not finished; here the second one's stored name is taken before it resumes.
    const running = await manager.prepare('Clip.mp4')
    await writeFile(path.join(directory, 'Clip.mp4'), 'the first download finished here')
    const resumed = await manager.prepare('ignored', running)
    assert.equal(path.basename(resumed.filePath), 'Clip (1).mp4')
    assert.equal(resumed.partialPath, `${resumed.filePath}.part`)
    assert.equal(await readFile(path.join(directory, 'Clip.mp4'), 'utf8'), 'the first download finished here')
    assert.equal(await manager.getPartialSize(resumed.partialPath), 0)
    await writeFile(resumed.partialPath, 'second')
    const final = await manager.finalize(resumed.partialPath, resumed.filePath)
    assert.equal(path.basename(final), 'Clip (1).mp4')
    assert.equal(await readFile(final, 'utf8'), 'second')
  })
})

test('a resumed partial download keeps its progress when it moves to a numbered name', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    const running = await manager.prepare('Show.mp4')
    await writeFile(running.partialPath, Buffer.alloc(77, 1))
    const scratch = await manager.prepareWorkDirectory(running.partialPath)
    await writeFile(path.join(scratch, 'media.f137.mp4.part'), 'half a stream')
    await writeFile(path.join(directory, 'Show.mp4'), 'someone else')

    const moved = await manager.prepare('ignored', running)
    assert.equal(path.basename(moved.filePath), 'Show (1).mp4')
    assert.equal(await manager.getPartialSize(moved.partialPath), 77)
    assert.equal(await manager.getPartialSize(running.partialPath), null)
    const newScratch = await manager.prepareWorkDirectory(moved.partialPath)
    assert.equal(await readFile(path.join(newScratch, 'media.f137.mp4.part'), 'utf8'), 'half a stream')
  })
})

test('a numbered name that is taken counts on from the plain name instead of stacking "(1) (1)"', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    await writeFile(path.join(directory, 'Talk.mp4'), 'a')
    await writeFile(path.join(directory, 'Talk (1).mp4'), 'b')
    const paths = await manager.prepare('Talk (1).mp4')
    assert.equal(path.basename(paths.filePath), 'Talk (2).mp4')
    await writeFile(paths.partialPath, 'c')
    assert.equal(path.basename(await manager.finalize(paths.partialPath, paths.filePath)), 'Talk (2).mp4')
  })
})

test('reuses valid persisted paths and reports the partial file size', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    const paths = await manager.prepare('archive.zip')
    await writeFile(paths.partialPath, Buffer.alloc(23, 7))

    const resumed = await manager.prepare('ignored.zip', paths)
    assert.deepEqual(resumed, paths)
    assert.equal(await manager.getPartialSize(paths.partialPath), 23)
  })
})

test('rejects persisted paths outside the managed directory', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(path.join(directory, 'downloads'))
    const outside = path.join(directory, 'outside.mp4')

    await assert.rejects(
      manager.prepare('video.mp4', { filePath: outside, partialPath: `${outside}.part` }),
      /outside the configured download directory/
    )
  })
})

test('rejects mismatched or incomplete persisted path pairs', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    const filePath = path.join(directory, 'video.mp4')

    await assert.rejects(
      manager.prepare('video.mp4', { filePath, partialPath: path.join(directory, 'other.mp4.part') }),
      /must be the final path followed by \.part/
    )
    await assert.rejects(
      manager.prepare('video.mp4', { filePath, partialPath: null }),
      /must be set together/
    )
  })
})

test('refuses to follow a symbolic link as the partial file', async (t) => {
  await withTempDirectory(async (directory) => {
    const root = path.join(directory, 'downloads')
    const manager = new DownloadFileManager(root)
    const outside = path.join(directory, 'outside.txt')
    await mkdir(root, { recursive: true })
    await writeFile(outside, 'keep me')
    const filePath = path.join(root, 'video.mp4')
    const partialPath = `${filePath}.part`
    try {
      await symlink(outside, partialPath)
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? (error as NodeJS.ErrnoException).code
        : undefined
      if (code === 'EPERM' || code === 'EACCES' || code === 'ENOTSUP') {
        t.skip('Symbolic-link creation is not permitted by this Windows environment.')
        return
      }
      throw error
    }

    await assert.rejects(
      manager.prepare('video.mp4', { filePath, partialPath }),
      /not a regular file/
    )
    assert.equal(await readFile(outside, 'utf8'), 'keep me')
  })
})

test('truncates a partial file and flushes it to disk', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    const paths = await manager.prepare('video.mp4')
    await writeFile(paths.partialPath, Buffer.alloc(128, 1))

    await manager.truncatePartial(paths.partialPath)
    assert.equal(await manager.getPartialSize(paths.partialPath), 0)
  })
})

test('finalizes without overwriting an existing file and removes the partial', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    const existing = path.join(directory, 'video.mp4')
    await writeFile(existing, 'original')

    const paths = await manager.prepare('video.mp4')
    await writeFile(paths.partialPath, 'new download')
    const finalPath = await manager.finalize(paths.partialPath, paths.filePath)

    assert.equal(finalPath, path.join(directory, 'video (1).mp4'))
    assert.equal(await readFile(existing, 'utf8'), 'original')
    assert.equal(await readFile(finalPath, 'utf8'), 'new download')
    assert.equal(await manager.getPartialSize(paths.partialPath), null)
  })
})

test('removes only the partial file and leaves the final path untouched', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    const paths = await manager.prepare('video.mp4')
    await writeFile(paths.filePath, 'final')
    await writeFile(paths.partialPath, 'partial')

    await manager.removePartial(paths.partialPath)
    await manager.removePartial(paths.partialPath)

    assert.equal(await readFile(paths.filePath, 'utf8'), 'final')
    assert.equal(await manager.getPartialSize(paths.partialPath), null)
  })
})

test('rejects a directory masquerading as a partial file', async () => {
  await withTempDirectory(async (directory) => {
    const manager = new DownloadFileManager(directory)
    const paths = await manager.prepare('video.mp4')
    await import('node:fs/promises').then(({ rm }) => rm(paths.partialPath))
    await mkdir(paths.partialPath)

    await assert.rejects(manager.getPartialSize(paths.partialPath), /not a regular file/)
    await assert.rejects(manager.removePartial(paths.partialPath), /Refusing to remove a directory/)
  })
})
