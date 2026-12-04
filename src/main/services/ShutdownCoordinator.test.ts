import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { ShutdownCoordinator } from './ShutdownCoordinator.ts'

test('runs tasks in registration order and reports them', async () => {
  const order: string[] = []
  const shutdown = new ShutdownCoordinator()
  shutdown.register('first', () => {
    order.push('first')
  })
  shutdown.register('second', async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    order.push('second')
  })
  const report = await shutdown.run(500)
  assert.deepEqual(order, ['first', 'second'])
  assert.deepEqual(report, { completed: ['first', 'second'], failed: [], timedOut: [] })
})

test('a failing task does not stop the others', async () => {
  const shutdown = new ShutdownCoordinator()
  let ran = false
  shutdown.register('bad', () => {
    throw new Error('boom')
  })
  shutdown.register('good', () => {
    ran = true
  })
  const report = await shutdown.run(500)
  assert.equal(ran, true)
  assert.deepEqual(report.completed, ['good'])
  assert.deepEqual(report.failed, [{ name: 'bad', message: 'boom' }])
})

test('a task that never finishes is abandoned after its time limit', async () => {
  const shutdown = new ShutdownCoordinator()
  shutdown.register('stuck', () => new Promise<void>(() => undefined))
  shutdown.register('after', () => undefined)
  const started = Date.now()
  const report = await shutdown.run(50)
  assert.deepEqual(report.timedOut, ['stuck'])
  assert.deepEqual(report.completed, ['after'])
  assert.ok(Date.now() - started < 1000)
})

test('run is idempotent and registration closes once shutdown starts', async () => {
  const shutdown = new ShutdownCoordinator()
  let count = 0
  shutdown.register('once', () => {
    count += 1
  })
  const [a, b] = await Promise.all([shutdown.run(200), shutdown.run(200)])
  assert.equal(a, b)
  assert.equal(count, 1)
  assert.throws(() => shutdown.register('late', () => undefined), /after shutdown has started/)
})