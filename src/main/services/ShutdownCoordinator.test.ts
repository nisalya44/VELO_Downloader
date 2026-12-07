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
  assert.deepEqual(report, { completed: ['first', 'second'], failed: [], timedOut: [], criticalFailed: [] })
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
test('critical tasks finish even when they exceed the ordinary timeout', async () => {
  const shutdown = new ShutdownCoordinator()
  const order: string[] = []

  shutdown.register('ordinary', () =>
    new Promise<void>(() => undefined)
  )

  shutdown.registerCritical('database-close', async () => {
    await new Promise((resolve) => setTimeout(resolve, 80))
    order.push('database-closed')
  })

  shutdown.register('after-critical', () => {
    order.push('after-critical')
  })

  const report = await shutdown.run(20)

  assert.deepEqual(report.timedOut, ['ordinary'])
  assert.deepEqual(report.completed, [
    'database-close',
    'after-critical'
  ])
  assert.deepEqual(order, [
    'database-closed',
    'after-critical'
  ])
})

test('a failed critical task blocks later cleanup and allows retry', async () => {
  const shutdown = new ShutdownCoordinator()
  let attempts = 0
  let laterTaskRan = false

  shutdown.registerCritical('database-close', () => {
    attempts += 1

    if (attempts === 1) {
      throw new Error('database close failed')
    }
  })

  shutdown.register('later-cleanup', () => {
    laterTaskRan = true
  })

  const first = await shutdown.run(100)

  assert.deepEqual(first.failed, [
    { name: 'database-close', message: 'database close failed' }
  ])
  assert.equal(laterTaskRan, false)

  const second = await shutdown.run(100)

  assert.equal(attempts, 2)
  assert.equal(laterTaskRan, true)
  assert.deepEqual(second.failed, [])
  assert.deepEqual(second.completed, [
    'database-close',
    'later-cleanup'
  ])
})

test('critical tasks run first and successful critical tasks are not repeated on retry', async () => {
  const shutdown = new ShutdownCoordinator()
  const order: string[] = []
  let databaseAttempts = 0

  shutdown.register('browser-cleanup', () => {
    order.push('browser-cleanup')
  })

  shutdown.registerCritical('first-critical', () => {
    order.push('first-critical')
  })

  shutdown.registerCritical('database-close', () => {
    order.push('database-close')
    databaseAttempts += 1

    if (databaseAttempts === 1) {
      throw new Error('temporary database failure')
    }
  })

  const first = await shutdown.run(100)

  assert.deepEqual(order, ['first-critical', 'database-close'])
  assert.deepEqual(first.criticalFailed, ['database-close'])

  const second = await shutdown.run(100)

  assert.deepEqual(order, [
    'first-critical',
    'database-close',
    'database-close',
    'browser-cleanup'
  ])

  assert.deepEqual(second.criticalFailed, [])
  assert.deepEqual(second.completed, [
    'first-critical',
    'database-close',
    'browser-cleanup'
  ])
})