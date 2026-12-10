/**
 * The signed-in Google account shown in VELO. Only what the interface needs: no tokens are
 * ever sent to, or stored by, the renderer.
 */
export interface AccountProfile {
  email: string
  name: string
  /** Validated Google profile picture address, or null (the UI then shows initials). */
  pictureUrl: string | null
}

export type AccountState =
  | {
      status: 'signed-out'
      /** False when no Google OAuth client ID has been set up yet (see GOOGLE_SIGN_IN.md). */
      configured: boolean
      /** Why the last attempt did not finish. Null for a normal signed-out state. */
      error: string | null
    }
  | { status: 'signing-in' }
  | { status: 'signed-in'; profile: AccountProfile }

/** Account API exposed to the trusted UI as window.velo.account. */
export interface AccountApi {
  getState(): Promise<AccountState>
  /** Opens Google sign-in in the default browser. Progress arrives through onChange. */
  signIn(): Promise<AccountState>
  cancelSignIn(): Promise<AccountState>
  signOut(): Promise<AccountState>
  /** Shows the native account menu (website views are drawn above HTML menus). */
  showMenu(): void
  /** Subscribes to account changes. Returns an unsubscribe function. */
  onChange(listener: (state: AccountState) => void): () => void
}
