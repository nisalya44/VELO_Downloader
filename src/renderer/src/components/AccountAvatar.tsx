import { useEffect, useState } from 'react'
import type { AccountProfile } from '@shared/account'
import { accountInitials } from '../stores/accountStore'

interface AccountAvatarProps {
  profile: AccountProfile
  size?: number
}

/** The Google profile picture, or the user's initials when there is none or it does not load. */
export function AccountAvatar({ profile, size = 28 }: AccountAvatarProps) {
  const [failed, setFailed] = useState(false)

  // A different picture deserves a fresh attempt.
  useEffect(() => setFailed(false), [profile.pictureUrl])

  if (profile.pictureUrl !== null && !failed) {
    return (
      <img
        src={profile.pictureUrl}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => setFailed(true)}
        className="rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    )
  }

  return (
    <span
      aria-hidden="true"
      className="flex items-center justify-center rounded-full bg-velo-accent font-semibold text-[#0a0a0f]"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}
    >
      {accountInitials(profile.name, profile.email)}
    </span>
  )
}
