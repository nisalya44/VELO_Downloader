import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runBulkDownloadAction, type BulkTarget } from '../src/main/downloads/bulkActions.ts'
import { bulkActionApplies, countBulkTargets, type DownloadStatus } from '../src/shared/downloads.ts'
import { downloadBulkActionRequestSchema } from '../src/shared/schemas.ts'

function fake(statuses: Record<string, DownloadStatus>, failOn: string[] = []) {
  const calls: string[] = []
  const state = new Map(Object.entries(statuses))
  const guard = (name: string, id: string): void => {
    calls.push(`${name}:${id}`)
    if (failOn.includes(id)) throw new Error('boom')
  }
  const target: BulkTarget = {
    list: () => [...state].map(([id, status]) => ({ id, status })),
    pause: async (id) => guard('pause', id),
    resume: async (id) => guard('resume', id),
    retry: async (id) => guard('retry', id),
    cancel: async (id) => guard('cancel', id),
    remove: async (id) => {
      guard('remove', id)
      state.delete(id)
    },
    discardPartialFiles: async (id) => guard('discard', id)
  }
  return { target, calls, state }
}

const mixed: Record<string, DownloadStatus> = {
  q: 'queued',
  d: 'downloading',
  m: 'merging',
  p: 'paused',
  f: 'failed',
  c: 'cancelled',
  done: 'completed'
}

test('each action applies only to the statuses it should', () => {
  const counts = countBulkTargets(Object.values(mixed).map((status) => ({ status })))
  assert.deepEqual(counts, { 'pause-all': 2, 'resume-all': 1, 'retry-all': 2, 'delete-unfinished': 6, 'delete-all': 7 })
  assert.equal(bulkActionApplies('pause-all', 'merging'), false)
  assert.equal(bulkActionApplies('retry-all', 'completed'), false)
})

test('pause all pauses waiting downloads first, then running ones, and leaves the rest', async () => {
  const { target, calls } = fake(mixed)
  const result = await runBulkDownloadAction('pause-all', target)
  assert.deepEqual(result, { affected: 2, failed: 0 })
  assert.deepEqual(calls, ['pause:q', 'pause:d'])
})

test('continue all resumes only paused downloads', async () => {
  const { target, calls } = fake(mixed)
  assert.deepEqual(await runBulkDownloadAction('resume-all', target), { affected: 1, failed: 0 })
  assert.deepEqual(calls, ['resume:p'])
})

test('restart all retries failed and cancelled downloads only', async () => {
  const { target, calls } = fake(mixed)
  assert.deepEqual(await runBulkDownloadAction('retry-all', target), { affected: 2, failed: 0 })
  assert.deepEqual(calls.sort(), ['retry:c', 'retry:f'])
})

test('delete all stops unfinished work, clears partial files, then removes every row', async () => {
  const { target, calls, state } = fake(mixed)
  const result = await runBulkDownloadAction('delete-all', target)
  assert.deepEqual(result, { affected: 7, failed: 0 })
  assert.equal(state.size, 0)
  // Unfinished work is cancelled first; a completed download is never cancelled.
  assert.ok(calls.indexOf('cancel:d') < calls.indexOf('discard:d'))
  assert.ok(calls.indexOf('discard:d') < calls.indexOf('remove:d'))
  assert.equal(calls.includes('cancel:done'), false)
  assert.equal(calls.includes('cancel:c'), false)
})

test('delete unfinished clears everything except completed downloads', async () => {
  const { target, calls, state } = fake(mixed)
  const result = await runBulkDownloadAction('delete-unfinished', target)
  assert.deepEqual(result, { affected: 6, failed: 0 })
  assert.deepEqual([...state.keys()], ['done'])
  assert.equal(calls.some((call) => call.endsWith(':done')), false)
  assert.ok(calls.indexOf('cancel:d') < calls.indexOf('remove:d'))
})

test('one failing download does not stop the others and is counted', async () => {
  const { target } = fake({ a: 'paused', b: 'paused', c: 'paused' }, ['b'])
  assert.deepEqual(await runBulkDownloadAction('resume-all', target), { affected: 2, failed: 1 })
})

test('nothing to do gives zero and an unknown action is rejected at the boundary', async () => {
  const { target } = fake({ done: 'completed' })
  assert.deepEqual(await runBulkDownloadAction('pause-all', target), { affected: 0, failed: 0 })
  assert.equal(downloadBulkActionRequestSchema.safeParse({ action: 'delete-all' }).success, true)
  assert.equal(downloadBulkActionRequestSchema.safeParse({ action: 'delete-unfinished' }).success, true)
  assert.equal(downloadBulkActionRequestSchema.safeParse({ action: 'wipe-disk' }).success, false)
  assert.equal(downloadBulkActionRequestSchema.safeParse({ action: 'pause-all', id: 'x' }).success, false)
})
