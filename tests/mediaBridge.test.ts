import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startBrowserBridge } from '../src/renderer/src/lib/browserBridge.ts'

type Pending<T> = {
  resolve: (value: T) => void
}

type Listener = (event: unknown) => void

function browserState(tabIds: string[]) {
  return {
    tabs: tabIds.map((id) => ({
      id,
      title: id,
      url: '',
      faviconUrl: null,
      hasPage: false,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      crashed: false
    })),
    activeTabId: tabIds[0] ?? '',
    fullscreen: false
  }
}

function mediaSnapshot(tabId: string, generation = 1, revision = 1) {
  return {
    tabId,
    generation,
    revision,
    candidates: []
  }
}

function makeFakeApi() {
  const listeners = new Set<Listener>()
  const statePending: Array<Pending<unknown>> = []
  const mediaPending: Array<{ tabId: string; pending: Pending<unknown> }> = []
  const mediaRequests: string[] = []

  const api = {
    onEvent(listener: Listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    getState() {
      return new Promise((resolve) => statePending.push({ resolve }))
    },

    getMediaSnapshot(tabId: string) {
      mediaRequests.push(tabId)

      return new Promise((resolve) => {
        mediaPending.push({
          tabId,
          pending: { resolve }
        })
      })
    }
  }

  return {
    api,
    statePending,
    mediaPending,
    mediaRequests,

    emit(event: unknown) {
      for (const listener of [...listeners]) listener(event)
    }
  }
}

function makeHandlers() {
  const log = {
    states: [] as unknown[],
    media: [] as unknown[],
    notices: [] as string[],
    commands: [] as string[],
    unavailable: 0
  }

  const handlers = {
    onState: (state: unknown) => log.states.push(state),
    onMediaSnapshot: (snapshot: unknown) => log.media.push(snapshot),
    onNotice: (text: string) => log.notices.push(text),
    onCommand: (command: string) => log.commands.push(command),
    onUnavailable: () => {
      log.unavailable += 1
    }
  }

  return { log, handlers }
}

const flush = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve))

test('initial state hydrates each live tab exactly once', async () => {
  const fake = makeFakeApi()
  const { handlers, log } = makeHandlers()

  startBrowserBridge(fake.api as never, handlers as never)
  await flush()

  fake.statePending[0].resolve(browserState(['tab-a', 'tab-b']))
  await flush()

  assert.deepEqual(fake.mediaRequests, ['tab-a', 'tab-b'])

  fake.emit({ type: 'state', state: browserState(['tab-a', 'tab-b']) })
  await flush()

  assert.deepEqual(fake.mediaRequests, ['tab-a', 'tab-b'])
  assert.equal(log.states.length, 2)
})

test('new tabs receive their own initial media snapshot request', async () => {
  const fake = makeFakeApi()
  const { handlers } = makeHandlers()

  startBrowserBridge(fake.api as never, handlers as never)
  await flush()

  fake.statePending[0].resolve(browserState(['tab-a']))
  await flush()

  fake.emit({ type: 'state', state: browserState(['tab-a', 'tab-b']) })
  await flush()

  assert.deepEqual(fake.mediaRequests, ['tab-a', 'tab-b'])
})

test('live media-state events reach the renderer only for known tabs', async () => {
  const fake = makeFakeApi()
  const { handlers, log } = makeHandlers()

  startBrowserBridge(fake.api as never, handlers as never)
  await flush()

  fake.statePending[0].resolve(browserState(['tab-a']))
  await flush()

  const known = mediaSnapshot('tab-a', 2, 4)
  const unknown = mediaSnapshot('tab-unknown', 1, 1)

  fake.emit({ type: 'media-state', snapshot: known })
  fake.emit({ type: 'media-state', snapshot: unknown })

  assert.deepEqual(log.media, [known])
})

test('a pending media snapshot is ignored after its tab closes', async () => {
  const fake = makeFakeApi()
  const { handlers, log } = makeHandlers()

  startBrowserBridge(fake.api as never, handlers as never)
  await flush()

  fake.statePending[0].resolve(browserState(['tab-a']))
  await flush()

  assert.equal(fake.mediaPending.length, 1)

  fake.emit({ type: 'state', state: browserState(['tab-b']) })
  await flush()

  fake.mediaPending[0].pending.resolve(mediaSnapshot('tab-a', 1, 1))
  await flush()

  assert.deepEqual(log.media, [])
})