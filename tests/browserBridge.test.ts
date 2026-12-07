import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { startBrowserBridge } from '../src/renderer/src/lib/browserBridge.ts'

type Listener = (event: unknown) => void

function snapshot(activeTabId: string, title = 'New Tab') {
  return {
    tabs: [
      { id: activeTabId, title, url: '', hasPage: false, loading: false, canGoBack: false, canGoForward: false, crashed: false }
    ],
    activeTabId,
    fullscreen: false
  }
}

/** A fake browser API that records what the bridge does and lets the test decide when the answer arrives. */
function makeFakeApi() {
  const listeners = new Set<Listener>()
  const calls: string[] = []
  const pending: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }> = []
  const api = {
    onEvent(listener: Listener) {
      calls.push('onEvent')
      listeners.add(listener)
      return () => {
        calls.push('unsubscribe')
        listeners.delete(listener)
      }
    },
    getState() {
      calls.push('getState')
      return new Promise((resolve, reject) => pending.push({ resolve, reject }))
    }
  }
  return {
    api,
    calls,
    listeners,
    pending,
    emit: (event: unknown) => {
      for (const listener of [...listeners]) listener(event)
    }
  }
}

function makeHandlers() {
  const log = { states: [] as unknown[], notices: [] as string[], commands: [] as string[], unavailable: 0 }
  const handlers = {
    onState: (state: unknown) => log.states.push(state),
    onNotice: (text: string) => log.notices.push(text),
    onCommand: (command: string) => log.commands.push(command),
    onUnavailable: () => {
      log.unavailable += 1
    }
  }
  return { log, handlers }
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

test('subscribes before it asks for the current state', async () => {
  const fake = makeFakeApi()
  const { handlers } = makeHandlers()
  startBrowserBridge(fake.api as never, handlers as never)
  await flush()
  assert.deepEqual(fake.calls, ['onEvent', 'getState'])
})

test('uses the answer when no event arrived first', async () => {
  const fake = makeFakeApi()
  const { handlers, log } = makeHandlers()
  startBrowserBridge(fake.api as never, handlers as never)
  await flush()
  fake.pending[0].resolve(snapshot('a'))
  await flush()
  assert.deepEqual(log.states, [snapshot('a')])
})

test('ignores a late answer once a snapshot event has arrived', async () => {
  const fake = makeFakeApi()
  const { handlers, log } = makeHandlers()
  startBrowserBridge(fake.api as never, handlers as never)
  await flush()
  fake.emit({ type: 'state', state: snapshot('newer', 'Newer') })
  fake.pending[0].resolve(snapshot('older', 'Older'))
  await flush()
  assert.deepEqual(log.states, [snapshot('newer', 'Newer')])
})

test('events after the answer apply in order and the last one wins', async () => {
  const fake = makeFakeApi()
  const { handlers, log } = makeHandlers()
  startBrowserBridge(fake.api as never, handlers as never)
  await flush()
  fake.pending[0].resolve(snapshot('a'))
  await flush()
  fake.emit({ type: 'state', state: snapshot('b') })
  fake.emit({ type: 'state', state: snapshot('c') })
  assert.deepEqual(log.states, [snapshot('a'), snapshot('b'), snapshot('c')])
})

test('stop() unsubscribes, ignores later events and a late answer, and is idempotent', async () => {
  const fake = makeFakeApi()
  const { handlers, log } = makeHandlers()
  const stop = startBrowserBridge(fake.api as never, handlers as never)
  await flush()
  stop()
  stop()
  assert.equal(fake.calls.filter((call) => call === 'unsubscribe').length, 1)
  assert.equal(fake.listeners.size, 0)
  fake.emit({ type: 'state', state: snapshot('x') })
  fake.pending[0].resolve(snapshot('y'))
  await flush()
  assert.deepEqual(log.states, [])
})

test('a failed request reports unavailable once, unless a snapshot arrived or the bridge stopped', async () => {
  const failing = makeFakeApi()
  const a = makeHandlers()
  startBrowserBridge(failing.api as never, a.handlers as never)
  await flush()
  failing.pending[0].reject(new Error('no ipc'))
  await flush()
  assert.equal(a.log.unavailable, 1)

  const recovered = makeFakeApi()
  const b = makeHandlers()
  startBrowserBridge(recovered.api as never, b.handlers as never)
  await flush()
  recovered.emit({ type: 'state', state: snapshot('ok') })
  recovered.pending[0].reject(new Error('late failure'))
  await flush()
  assert.equal(b.log.unavailable, 0)

  const stopped = makeFakeApi()
  const c = makeHandlers()
  const stop = startBrowserBridge(stopped.api as never, c.handlers as never)
  await flush()
  stop()
  stopped.pending[0].reject(new Error('after stop'))
  await flush()
  assert.equal(c.log.unavailable, 0)
})

test('a request that throws immediately counts as unavailable', async () => {
  const { handlers, log } = makeHandlers()
  const api = {
    onEvent: () => () => undefined,
    getState: () => {
      throw new Error('window.velo.browser is missing')
    }
  }
  startBrowserBridge(api as never, handlers as never)
  await flush()
  assert.equal(log.unavailable, 1)
})

test('notice and command events reach their handlers', async () => {
  const fake = makeFakeApi()
  const { handlers, log } = makeHandlers()
  startBrowserBridge(fake.api as never, handlers as never)
  fake.emit({ type: 'notice', text: 'Tab limit reached (30).' })
  fake.emit({ type: 'command', command: 'focus-address' })
  fake.emit({ type: 'command', command: 'open-downloads' })
  assert.deepEqual(log.notices, ['Tab limit reached (30).'])
  assert.deepEqual(log.commands, ['focus-address', 'open-downloads'])
  assert.deepEqual(log.states, [])
})

test('StrictMode pattern (start, stop, start) leaves one listener and ignores the first run\'s late answer', async () => {
  const fake = makeFakeApi()
  const { handlers, log } = makeHandlers()

  const stopFirst = startBrowserBridge(fake.api as never, handlers as never)
  await flush()
  stopFirst()
  startBrowserBridge(fake.api as never, handlers as never)
  await flush()

  assert.equal(fake.listeners.size, 1)
  assert.equal(fake.pending.length, 2)
  fake.pending[0].resolve(snapshot('stale', 'Stale'))
  fake.pending[1].resolve(snapshot('fresh', 'Fresh'))
  await flush()
  assert.deepEqual(log.states, [snapshot('fresh', 'Fresh')])
})

test('stopping before the question is sent skips the question entirely', async () => {
  const fake = makeFakeApi()
  const { handlers } = makeHandlers()
  const stop = startBrowserBridge(fake.api as never, handlers as never)
  stop()
  await flush()
  assert.deepEqual(fake.calls, ['onEvent', 'unsubscribe'])
})