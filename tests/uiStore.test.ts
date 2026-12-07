import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { useUiStore } from '../src/renderer/src/stores/uiStore.ts'

function reset(): void {
  useUiStore.setState({
    view: 'browser',
    detectionOpen: false,
    notice: null,
    addressFocusRequest: 0
  })
}

test('address focus requests increment independently so Toolbar handles repeated requests', () => {
  reset()

  const requestAddressFocus = useUiStore.getState().requestAddressFocus

  requestAddressFocus()
  assert.equal(useUiStore.getState().addressFocusRequest, 1)

  requestAddressFocus()
  assert.equal(useUiStore.getState().addressFocusRequest, 2)
})