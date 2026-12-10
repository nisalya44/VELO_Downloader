import { create } from 'zustand'
import type { AccountState } from '@shared/account'

interface AccountStoreState {
  /** Null until the main process has answered. */
  account: AccountState | null
  apply: (state: AccountState) => void
}

/** Mirrors the Google account state owned by the main process. The renderer never holds tokens. */
export const useAccountStore = create<AccountStoreState>()((set) => ({
  account: null,
  apply: (state) => set({ account: state })
}))

/** Up to two letters for the avatar when there is no picture. */
export function accountInitials(name: string, email: string): string {
  const words = name.trim().split(/\s+/).filter((word) => word !== '')
  const letters = words.length >= 2 ? [words[0], words[words.length - 1]] : [words[0] ?? email]
  const initials = letters
    .map((word) => Array.from(word ?? '')[0] ?? '')
    .join('')
    .toUpperCase()
  return initials === '' ? '?' : initials
}
