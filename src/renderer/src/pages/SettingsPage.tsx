import { useEffect, useState, type ReactNode } from 'react'
import type { DownloadFolderView } from '@shared/settings'
import { AccountAvatar } from '../components/AccountAvatar'
import { AppearanceSection } from '../components/AppearanceSection'
import { ClockIcon, DownloadIcon, ImageIcon, LockIcon, SlidersIcon, UserIcon } from '../components/ui/Icons'
import { Card, Switch, fieldClass } from '../components/ui/primitives'
import { CONCURRENCY_MAX, CONCURRENCY_MIN, clampConcurrency, parseHomePage } from '../lib/validation'
import { useAccountStore } from '../stores/accountStore'
import { useSettingsStore, type DefaultFormat, type DefaultQuality, type HomeButtonTarget } from '../stores/settingsStore'
import { useAppearanceStore } from '../stores/appearanceStore'
import { useUiStore } from '../stores/uiStore'

const QUALITY_OPTIONS: ReadonlyArray<{ value: DefaultQuality; label: string }> = [
  { value: 'best', label: 'Best available' },
  { value: '2160p', label: '2160p (4K)' },
  { value: '1440p', label: '1440p (2K)' },
  { value: '1080p', label: '1080p (Full HD)' },
  { value: '720p', label: '720p (HD)' },
  { value: '480p', label: '480p (SD)' },
  { value: '360p', label: '360p' }
]

const FORMAT_OPTIONS: ReadonlyArray<{ value: DefaultFormat; label: string }> = [
  { value: 'mp4', label: 'MP4 (most compatible)' },
  { value: 'webm', label: 'WebM' },
  { value: 'mkv', label: 'MKV' }
]

const stepButtonClass =
  'app-no-drag flex h-9 w-9 items-center justify-center rounded-lg border border-velo-border bg-velo-card text-velo-text transition-colors enabled:hover:border-velo-accent disabled:cursor-not-allowed disabled:opacity-40'

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section>
      {title ? <h2 className="mb-2.5 text-[11px] font-medium tracking-wider text-velo-muted uppercase">{title}</h2> : null}
      <Card className="divide-y divide-velo-border">{children}</Card>
    </section>
  )
}

interface SettingRowProps {
  title: string
  description: string
  children: ReactNode
}

function SettingRow({ title, description, children }: SettingRowProps) {
  return (
    <div className="flex items-center justify-between gap-6 px-5 py-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-velo-text">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-velo-muted">{description}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">{children}</div>
    </div>
  )
}

const folderButtonClass =
  'app-no-drag h-9 rounded-lg border border-velo-border bg-velo-card px-4 text-sm text-velo-text transition-colors enabled:hover:border-velo-accent disabled:cursor-not-allowed disabled:opacity-40'

/** The download folder is saved by the main process, unlike the other settings on this page. */
function DownloadFolderRow() {
  const [folder, setFolder] = useState<DownloadFolderView | null>(null)
  const [busy, setBusy] = useState(false)
  const showNotice = useUiStore((state) => state.showNotice)

  const run = async (request: () => Promise<DownloadFolderView>): Promise<void> => {
    setBusy(true)
    try {
      setFolder(await request())
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The download folder could not be changed.'
      showNotice(message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void run(() => window.velo.settings.getDownloadFolder())
  }, [])

  return (
    <div className="px-5 py-4">
      <p className="text-sm font-medium text-velo-text">Download folder</p>
      <p className="mt-0.5 text-xs leading-relaxed text-velo-muted">
        Choose a location and VELO saves everything in a VELO_Downloads folder there. Files you already have stay where they are.
      </p>
      <p className="mt-2 break-all text-xs text-velo-text select-text">{folder?.path ?? 'Loading...'}</p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => window.velo.settings.chooseDownloadFolder())}
          className={folderButtonClass}
        >
          Change location
        </button>
        <button
          type="button"
          disabled={busy || folder === null || folder.isDefault}
          onClick={() => void run(() => window.velo.settings.resetDownloadFolder())}
          className={folderButtonClass}
        >
          Use default location
        </button>
      </div>
    </div>
  )
}

/** The Google account of VELO itself. */
function AccountSection() {
  const account = useAccountStore((state) => state.account)

  return (
    <Section>
      <div className="flex items-center justify-between gap-6 px-5 py-4">
        {account?.status === 'signed-in' ? (
          <>
            <div className="flex min-w-0 items-center gap-3">
              <AccountAvatar profile={account.profile} size={40} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-velo-text">{account.profile.name}</p>
                <p className="truncate text-xs text-velo-muted select-text">{account.profile.email}</p>
              </div>
            </div>
            <button type="button" onClick={() => void window.velo.account.signOut()} className={folderButtonClass}>
              Sign out
            </button>
          </>
        ) : (
          <>
            <div className="min-w-0">
              <p className="text-sm font-medium text-velo-text">Sign in to VELO with Google</p>
              <p className="mt-0.5 text-xs leading-relaxed text-velo-muted">
                {account?.status === 'signing-in'
                  ? 'Finish signing in on the Google page that opened in your default browser.'
                  : account !== null && !account.configured
                    ? 'Needs a Google OAuth client ID first. See GOOGLE_SIGN_IN.md in the VELO folder for the short setup.'
                    : 'Google asks you to sign in with your default browser. VELO only keeps your name, email and picture.'}
              </p>
            </div>
            {account?.status === 'signing-in' ? (
              <button type="button" onClick={() => void window.velo.account.cancelSignIn()} className={folderButtonClass}>
                Cancel
              </button>
            ) : (
              <button
                type="button"
                disabled={account === null}
                onClick={() => void window.velo.account.signIn()}
                className={folderButtonClass}
              >
                Sign in with Google
              </button>
            )}
          </>
        )}
      </div>

    </Section>
  )
}

type Category = 'general' | 'appearance' | 'downloads' | 'privacy' | 'account'

const CATEGORIES: ReadonlyArray<{ id: Category; label: string; hint: string; icon: ReactNode }> = [
  { id: 'general', label: 'General', hint: 'Home button, start-up and notifications', icon: <SlidersIcon size={16} /> },
  { id: 'appearance', label: 'Appearance', hint: 'Theme and start page background', icon: <ImageIcon size={16} /> },
  { id: 'downloads', label: 'Downloads', hint: 'Folder, quality, format and speed', icon: <DownloadIcon size={16} /> },
  { id: 'privacy', label: 'Privacy', hint: 'Browsing data and incognito', icon: <LockIcon size={16} /> },
  { id: 'account', label: 'Account', hint: 'Your Google account in VELO', icon: <UserIcon size={16} /> }
]

const HOME_OPTIONS: ReadonlyArray<{ value: HomeButtonTarget; label: string }> = [
  { value: 'start-page', label: 'VELO start page' },
  { value: 'custom', label: 'A website of my choice' }
]

let lastCategory: Category = 'general'

/** Settings, grouped into categories with a list on the left. Choices are saved straight away. */
export function SettingsPage() {
  const homeButton = useSettingsStore((state) => state.homeButton)
  const homePage = useSettingsStore((state) => state.homePage)
  const defaultQuality = useSettingsStore((state) => state.defaultQuality)
  const defaultFormat = useSettingsStore((state) => state.defaultFormat)
  const maxConcurrent = useSettingsStore((state) => state.maxConcurrentDownloads)
  const createSubfolders = useSettingsStore((state) => state.createSubfolders)
  const clipboardDetection = useSettingsStore((state) => state.clipboardDetection)
  const notifications = useSettingsStore((state) => state.notifications)
  const update = useSettingsStore((state) => state.update)
  const reset = useSettingsStore((state) => state.reset)
  const resetAppearance = useAppearanceStore((state) => state.reset)
  const showNotice = useUiStore((state) => state.showNotice)
  const setView = useUiStore((state) => state.setView)

  // Remember the open category while VELO runs, so returning to Settings lands in the same place.
  const [category, setCategoryState] = useState<Category>(lastCategory)
  const setCategory = (next: Category): void => {
    lastCategory = next
    setCategoryState(next)
  }

  const [draft, setDraft] = useState(homePage)
  const [homeError, setHomeError] = useState<string | null>(null)

  // Keep the field in sync when the stored value changes (for example after a reset).
  useEffect(() => {
    setDraft(homePage)
    setHomeError(null)
  }, [homePage])

  const commitHomePage = (): void => {
    const result = parseHomePage(draft)
    if (!result.ok) {
      setHomeError(result.reason)
      return
    }
    setHomeError(null)
    setDraft(result.value)
    if (result.value !== homePage) update('homePage', result.value)
  }

  const handleReset = (): void => {
    reset()
    resetAppearance()
    setDraft(useSettingsStore.getState().homePage)
    setHomeError(null)
    showNotice('Settings reset to defaults. Your theme was kept.')
  }

  const current = CATEGORIES.find((item) => item.id === category) ?? CATEGORIES[0]

  return (
    <div className="flex h-full min-h-0">
      <nav aria-label="Settings categories" className="flex w-60 shrink-0 flex-col border-r border-velo-border px-3 py-6">
        <h1 className="px-3 text-xl font-semibold tracking-tight text-velo-text">Settings</h1>
        <div className="mt-5 flex flex-col gap-1">
          {CATEGORIES.map((item) => {
            const active = item.id === category
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setCategory(item.id)}
                className={`app-no-drag flex h-10 items-center gap-3 rounded-xl px-3 text-left text-sm transition-colors ${
                  active ? 'bg-velo-accent/15 font-medium text-velo-text' : 'text-velo-muted hover:bg-velo-card hover:text-velo-text'
                }`}
              >
                <span className={active ? 'text-velo-accent' : ''}>{item.icon}</span>
                {item.label}
              </button>
            )
          })}
        </div>
        <div className="mt-auto px-1">
          <button
            type="button"
            onClick={handleReset}
            className="app-no-drag h-9 w-full rounded-lg border border-velo-border bg-velo-card px-4 text-sm text-velo-text transition-colors hover:border-velo-accent"
          >
            Reset to defaults
          </button>
        </div>
      </nav>

      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 px-8 py-6">
          <div>
            <h2 className="text-lg font-semibold text-velo-text">{current.label}</h2>
            <p className="mt-0.5 text-sm text-velo-muted">{current.hint}</p>
          </div>

          {category === 'general' ? (
            <>
              <Section title="Home button">
                <SettingRow title="Home button opens" description="What the house button in the toolbar takes you to.">
                  <select
                    value={homeButton}
                    aria-label="Home button opens"
                    onChange={(event) => {
                      const match = HOME_OPTIONS.find((option) => option.value === event.target.value)
                      if (match) update('homeButton', match.value)
                    }}
                    className={`${fieldClass} w-56`}
                  >
                    {HOME_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </SettingRow>

                {homeButton === 'custom' ? (
                  <SettingRow title="Home website" description="The address the Home button opens.">
                    <input
                      type="text"
                      value={draft}
                      spellCheck={false}
                      autoComplete="off"
                      aria-label="Home page address"
                      aria-invalid={homeError !== null}
                      onChange={(event) => setDraft(event.target.value)}
                      onBlur={commitHomePage}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') commitHomePage()
                        if (event.key === 'Escape') {
                          setDraft(homePage)
                          setHomeError(null)
                          event.currentTarget.blur()
                        }
                      }}
                      className={`${fieldClass} w-72 ${homeError !== null ? 'ring-1 ring-velo-danger' : ''}`}
                    />
                    {homeError !== null ? <p className="max-w-72 text-right text-[11px] text-velo-danger">Not applied: {homeError}</p> : null}
                  </SettingRow>
                ) : null}
              </Section>

              <Section title="Behaviour">
                <SettingRow
                  title="Clipboard link detection"
                  description="Offer to open a web address when you copy one. This preference takes effect in a future phase."
                >
                  <Switch checked={clipboardDetection} label="Detect links copied to the clipboard" onChange={(next) => update('clipboardDetection', next)} />
                </SettingRow>
                <SettingRow title="Notifications" description="Configure future download notifications.">
                  <Switch checked={notifications} label="Show download notifications" onChange={(next) => update('notifications', next)} />
                </SettingRow>
              </Section>
            </>
          ) : null}

          {category === 'appearance' ? <AppearanceSection /> : null}

          {category === 'downloads' ? (
            <Section>
              <DownloadFolderRow />

              <SettingRow title="Default quality" description="The quality VELO suggests first when several are available.">
                <select
                  value={defaultQuality}
                  aria-label="Default quality"
                  onChange={(event) => {
                    const match = QUALITY_OPTIONS.find((option) => option.value === event.target.value)
                    if (match) update('defaultQuality', match.value)
                  }}
                  className={`${fieldClass} w-56`}
                >
                  {QUALITY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </SettingRow>

              <SettingRow title="Default format" description="The file format preferred when a choice exists.">
                <select
                  value={defaultFormat}
                  aria-label="Default format"
                  onChange={(event) => {
                    const match = FORMAT_OPTIONS.find((option) => option.value === event.target.value)
                    if (match) update('defaultFormat', match.value)
                  }}
                  className={`${fieldClass} w-56`}
                >
                  {FORMAT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </SettingRow>

              <SettingRow
                title="Simultaneous downloads"
                description={`How many downloads run at the same time (${CONCURRENCY_MIN} to ${CONCURRENCY_MAX}).`}
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Decrease simultaneous downloads"
                    disabled={maxConcurrent <= CONCURRENCY_MIN}
                    onClick={() => update('maxConcurrentDownloads', clampConcurrency(maxConcurrent - 1))}
                    className={stepButtonClass}
                  >
                    -
                  </button>
                  <span aria-live="polite" className="w-8 text-center text-sm text-velo-text tabular-nums">
                    {maxConcurrent}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase simultaneous downloads"
                    disabled={maxConcurrent >= CONCURRENCY_MAX}
                    onClick={() => update('maxConcurrentDownloads', clampConcurrency(maxConcurrent + 1))}
                    className={stepButtonClass}
                  >
                    +
                  </button>
                </div>
              </SettingRow>

              <SettingRow title="Organise into subfolders" description="Save each download in a folder named after its website.">
                <Switch checked={createSubfolders} label="Organise downloads into subfolders" onChange={(next) => update('createSubfolders', next)} />
              </SettingRow>
            </Section>
          ) : null}

          {category === 'privacy' ? (
            <Section>
              <SettingRow title="Browsing history and data" description="See, search and clear the pages you visited. Shortcut: Ctrl+Shift+Delete.">
                <button type="button" onClick={() => setView('history')} className={folderButtonClass}>
                  <span className="inline-flex items-center gap-2">
                    <ClockIcon size={15} />
                    Open history
                  </span>
                </button>
              </SettingRow>
              <SettingRow title="Incognito window" description="Pages opened there stay out of your history. Shortcut: Ctrl+Shift+N.">
                <button type="button" onClick={() => window.velo.appMenu.run('new-incognito')} className={folderButtonClass}>
                  Open incognito window
                </button>
              </SettingRow>
            </Section>
          ) : null}

          {category === 'account' ? <AccountSection /> : null}
        </div>
      </div>
    </div>
  )
}
