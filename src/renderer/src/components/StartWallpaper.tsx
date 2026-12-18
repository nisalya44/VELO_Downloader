import { useId } from 'react'
import { useAppearanceStore, type AppearanceValues } from '../stores/appearanceStore'

/** The animated VELO flow: wide blurred ribbons under thin bright ones. Colours come from CSS. */
function Flow({ still = false }: { still?: boolean }) {
  // Unique ids so the start page and the settings previews can show the flow at the same time.
  const id = useId().replace(/:/g, '')
  const stop = (name: string) => ({ stopColor: `var(--velo-flow-${name})` })
  const defs = (
    <defs>
      <linearGradient id={`${id}a`} x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" style={stop('1')} />
        <stop offset="0.55" style={stop('2')} />
        <stop offset="1" style={stop('1')} />
      </linearGradient>
      <linearGradient id={`${id}b`} x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" style={stop('4')} />
        <stop offset="0.5" style={stop('3')} />
        <stop offset="1" style={stop('3')} stopOpacity="0.2" />
      </linearGradient>
      <filter id={`${id}w`} x="-20%" y="-50%" width="140%" height="200%">
        <feGaussianBlur stdDeviation="26" />
      </filter>
      <filter id={`${id}s`} x="-20%" y="-50%" width="140%" height="200%">
        <feGaussianBlur stdDeviation="3.5" />
      </filter>
    </defs>
  )
  // Two stacked SVGs: the blur is painted once and the browser then moves each as a GPU layer.
  return (
    <>
      <svg className={`velo-flow ${still ? '' : 'velo-flow-wide'}`} viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice">
        {defs}
        <g filter={`url(#${id}w)`} fill="none" strokeLinecap="round" opacity="0.7">
          <path d="M-120 250 C 240 110 520 430 840 250 S 1180 90 1340 180" stroke={`url(#${id}a)`} strokeWidth="110" />
          <path d="M-120 560 C 260 420 560 720 880 540 S 1200 400 1340 470" stroke={`url(#${id}b)`} strokeWidth="130" />
          <path d="M-120 760 C 300 660 620 860 920 720 S 1220 640 1340 690" stroke={`url(#${id}a)`} strokeWidth="70" opacity="0.6" />
        </g>
      </svg>
      <svg className={`velo-flow ${still ? '' : 'velo-flow-thin'}`} viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice">
        {defs}
        <g filter={`url(#${id}s)`} fill="none" strokeLinecap="round">
          <path d="M-120 300 C 230 170 520 470 850 290 S 1180 140 1340 220" stroke={`url(#${id}a)`} strokeWidth="10" opacity="0.9" />
          <path d="M-120 520 C 270 390 570 690 890 505 S 1200 380 1340 440" stroke={`url(#${id}b)`} strokeWidth="16" opacity="0.85" />
          <path d="M-120 610 C 280 500 580 760 900 590 S 1210 470 1340 530" stroke={`url(#${id}b)`} strokeWidth="5" opacity="0.7" />
          <path d="M-120 720 C 300 630 610 830 920 690 S 1220 610 1340 650" stroke={`url(#${id}a)`} strokeWidth="7" opacity="0.6" />
        </g>
      </svg>
    </>
  )
}

interface StartWallpaperProps {
  /** Overrides the saved choice (used by the settings previews). */
  values?: Pick<AppearanceValues, 'wallpaper' | 'customImage' | 'dim' | 'blur'>
  /** Previews stay still and skip the grain and vignette. */
  preview?: boolean
}

/** The start page background, drawn from the user's appearance settings. */
export function StartWallpaper({ values, preview = false }: StartWallpaperProps) {
  const saved = useAppearanceStore()
  const { wallpaper, customImage, dim, blur } = values ?? saved

  return (
    <div className="velo-wallpaper" aria-hidden="true">
      {wallpaper === 'custom' && customImage ? (
        <>
          <div
            className="velo-custom-wallpaper"
            style={{
              backgroundImage: `url("${customImage}")`,
              filter: blur > 0 ? `blur(${preview ? blur / 4 : blur}px)` : undefined,
              // Blur pulls the edges in; scale slightly so no frame shows.
              transform: blur > 0 ? 'scale(1.06)' : undefined
            }}
          />
          <div className="absolute inset-0 bg-[#07061a]" style={{ opacity: dim / 100 }} />
        </>
      ) : wallpaper === 'flow' ? (
        <Flow still={preview} />
      ) : (
        <div className={`absolute inset-0 velo-preset-${wallpaper}`} />
      )}
      {preview ? null : (
        <>
          <div className="velo-vignette" />
          <div className="velo-grain" />
        </>
      )}
    </div>
  )
}
