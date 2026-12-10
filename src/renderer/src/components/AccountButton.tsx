import { useAccountStore } from '../stores/accountStore'
import { AccountAvatar } from './AccountAvatar'
import { UserIcon } from './ui/Icons'

/**
 * The account button at the right of the title bar. Its menu is native (the main process draws it),
 * because website views are drawn above anything HTML could show.
 */
export function AccountButton() {
  const account = useAccountStore((state) => state.account)

  const label =
    account?.status === 'signed-in'
      ? `${account.profile.name} (${account.profile.email})`
      : account?.status === 'signing-in'
        ? 'Waiting for Google sign-in...'
        : 'Sign in with Google'

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-haspopup="menu"
      onClick={() => window.velo.account.showMenu()}
      className={`app-no-drag ml-2 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-velo-card ${
        account?.status === 'signing-in' ? 'animate-pulse text-velo-accent' : 'text-velo-muted hover:text-velo-text'
      }`}
    >
      {account?.status === 'signed-in' ? <AccountAvatar profile={account.profile} size={26} /> : <UserIcon size={18} />}
    </button>
  )
}
