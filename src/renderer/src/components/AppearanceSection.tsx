import { useRef, useState, type ReactNode } from 'react'
import type { ThemeChoice } from '@shared/settings'
import { isIncognitoWindow } from '../lib/windowMode'
import { prepareWallpaper } from '../lib/wallpaperImage'
import { useAppearanceStore, type AppearanceValues } from '../stores/appearanceStore'
import { useUiStore } from '../stores/uiStore'
import { StartWallpaper } from './StartWallpaper'
import { CheckIcon, ImageIcon, PlusIcon, TrashIcon } from './ui/Icons'
import { Card } from './ui/primitives'

const PRESETS: ReadonlyArray<{ id: AppearanceValues['wallpaper']; label: string }> = [
  { id: 'flow', label: 'VELO Flow' },
  { id: 'aurora', label: 'Aurora' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'midnight', label: 'Midnight' }
]

const buttonClass =
  'app-no-drag inline-flex h-9 items-center gap-2 rounded-lg border border-velo-border bg-velo-card px-3.5 text-sm text-velo-text transition-colors enabled:hover:border-velo-accent disabled:cursor-not-allowed disabled:opacity-40'

function Swatch({
  label,
  selected,
  onClick,
  values
}: {
  label: string
  selected: boolean
  onClick: () => void
  values: AppearanceValues
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={selected} className="app-no-drag group flex flex-col gap-1.5 text-left">
      <span
        className={`relative block aspect-video w-full overflow-hidden rounded-xl border-2 transition-all ${
          selected ? 'border-velo-accent shadow-[0_0_0_3px_rgb(122_92_255/0.2)]' : 'border-velo-border group-hover:border-velo-muted'
        }`}
      >
        <StartWallpaper values={values} preview />
        {selected ? (
          <span className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-velo-accent text-white">
            <CheckIcon size={12} />
          </span>
        ) : null}
      </span>
      <span className={`text-xs ${selected ? 'text-velo-text' : 'text-velo-muted'}`}>{label}</span>
    </button>
  )
}

function Slider({ label, value, max, unit, onChange }: { label: string; value: number; max: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-3 text-xs text-velo-muted">
      <span className="w-20 shrink-0">{label}</span>
      <input
        type="range"
        min={0}
        max={max}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="app-no-drag h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--color-velo-accent)]"
      />
      <span className="w-12 shrink-0 text-right text-velo-text tabular-nums">
        {value}
        {unit}
      </span>
    </label>
  )
}

const THEMES: ReadonlyArray<{ id: ThemeChoice; label: string; preview: ReactNode }> = [
  {
    id: 'system',
    label: 'System',
    preview: (
      <>
        <span className="absolute inset-y-0 left-0 w-1/2 bg-[#ecebf5]" />
        <span className="absolute inset-y-0 right-0 w-1/2 bg-[#0c0b1a]" />
      </>
    )
  },
  { id: 'dark', label: 'Dark', preview: <span className="absolute inset-0 bg-[#0c0b1a]" /> },
  { id: 'light', label: 'Light', preview: <span className="absolute inset-0 bg-[#ecebf5]" /> }
]

/** Dark, light, or follow Windows. Websites are told the same choice. */
function ThemeCard() {
  const theme = useAppearanceStore((state) => state.theme)
  const setTheme = useAppearanceStore((state) => state.setTheme)

  return (
    <Card className="px-5 py-4">
      <p className="text-sm font-medium text-velo-text">Theme</p>
      <p className="mt-0.5 text-xs leading-relaxed text-velo-muted">
        {isIncognitoWindow
          ? 'Incognito windows always use the night theme. Your choice applies to normal windows.'
          : 'Applies to VELO and tells websites which colour scheme to show.'}
      </p>
      <div className="mt-4 grid max-w-md grid-cols-3 gap-3">
        {THEMES.map((item) => {
          const selected = theme === item.id
          return (
            <button key={item.id} type="button" aria-pressed={selected} onClick={() => setTheme(item.id)} className="app-no-drag group flex flex-col gap-1.5 text-left">
              <span
                className={`relative block h-16 overflow-hidden rounded-xl border-2 transition-all ${
                  selected ? 'border-velo-accent shadow-[0_0_0_3px_rgb(122_92_255/0.2)]' : 'border-velo-border group-hover:border-velo-muted'
                }`}
              >
                {item.preview}
                {/* A tiny window sketch: rail, bar and accent. */}
                <span className="absolute top-2 bottom-2 left-2 w-2 rounded bg-[#7a5cff]/70" />
                <span className="absolute top-2 right-2 left-6 h-2 rounded bg-[#8f8cab]/50" />
                {selected ? (
                  <span className="absolute right-1.5 bottom-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-velo-accent text-white">
                    <CheckIcon size={12} />
                  </span>
                ) : null}
              </span>
              <span className={`text-xs ${selected ? 'text-velo-text' : 'text-velo-muted'}`}>{item.label}</span>
            </button>
          )
        })}
      </div>
    </Card>
  )
}

/** Theme, plus the start page background: built-in wallpapers or the user's own image. */
export function AppearanceSection() {
  const appearance = useAppearanceStore()
  const showNotice = useUiStore((state) => state.showNotice)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const warnIfUnsaved = (saved: boolean): void => {
    if (!saved) showNotice('Background applied, but it could not be saved. It will reset when VELO restarts.')
  }

  const handleFile = async (file: File | undefined): Promise<void> => {
    if (!file) return
    setBusy(true)
    try {
      const dataUrl = await prepareWallpaper(file)
      warnIfUnsaved(appearance.setCustomImage(dataUrl))
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'That image could not be used.')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const base: AppearanceValues = { ...appearance, dim: 0, blur: 0 }

  return (
    <div className="space-y-4">
      <ThemeCard />
      <Card className="px-5 py-4">
        <p className="text-sm font-medium text-velo-text">Start page background</p>
        <p className="mt-0.5 text-xs leading-relaxed text-velo-muted">
          Shown on new tabs. Your own image stays on this computer and is saved right away.
        </p>

        <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-5">
          {PRESETS.map((preset) => (
            <Swatch
              key={preset.id}
              label={preset.label}
              selected={appearance.wallpaper === preset.id}
              onClick={() => warnIfUnsaved(appearance.setWallpaper(preset.id))}
              values={{ ...base, wallpaper: preset.id }}
            />
          ))}

          {appearance.customImage ? (
            <Swatch
              label="Your image"
              selected={appearance.wallpaper === 'custom'}
              onClick={() => warnIfUnsaved(appearance.setWallpaper('custom'))}
              values={{ ...appearance, wallpaper: 'custom' }}
            />
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="app-no-drag group flex flex-col gap-1.5 text-left disabled:opacity-50"
            >
              <span className="flex aspect-video w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-velo-border text-velo-muted transition-colors group-hover:border-velo-accent group-hover:text-velo-text">
                <PlusIcon size={18} />
              </span>
              <span className="text-xs text-velo-muted">{busy ? 'Loading…' : 'Your image'}</span>
            </button>
          )}
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp"
          className="hidden"
          onChange={(event) => void handleFile(event.target.files?.[0])}
        />

        {appearance.customImage ? (
          <div className="mt-4 space-y-3 border-t border-velo-border pt-4">
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className={buttonClass}>
                <ImageIcon size={15} />
                {busy ? 'Loading…' : 'Change image'}
              </button>
              <button type="button" onClick={() => warnIfUnsaved(appearance.removeCustomImage())} className={buttonClass}>
                <TrashIcon size={15} />
                Remove image
              </button>
            </div>
            <Slider label="Darken" value={appearance.dim} max={80} unit="%" onChange={(v) => warnIfUnsaved(appearance.setDim(v))} />
            <Slider label="Blur" value={appearance.blur} max={20} unit="px" onChange={(v) => warnIfUnsaved(appearance.setBlur(v))} />
          </div>
        ) : null}
      </Card>
    </div>
  )
}
