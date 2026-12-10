import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { accountInitials, useAccountStore } from '../src/renderer/src/stores/accountStore.ts'

test('the store starts empty and mirrors what the main process sends', () => {
  useAccountStore.setState({ account: null })
  assert.equal(useAccountStore.getState().account, null)

  useAccountStore.getState().apply({ status: 'signing-in' })
  assert.deepEqual(useAccountStore.getState().account, { status: 'signing-in' })

  const profile = { email: 'sam@example.com', name: 'Sam Silva', pictureUrl: null }
  useAccountStore.getState().apply({ status: 'signed-in', profile })
  assert.deepEqual(useAccountStore.getState().account, { status: 'signed-in', profile })
})

test('initials come from the first and last word of the name', () => {
  assert.equal(accountInitials('Sam Silva', 'sam@example.com'), 'SS')
  assert.equal(accountInitials('Sam Quentin Silva', 'sam@example.com'), 'SS')
  assert.equal(accountInitials('sam', 'sam@example.com'), 'S')
  assert.equal(accountInitials('  ', 'zed@example.com'), 'Z')
  assert.equal(accountInitials('', ''), '?')
})
