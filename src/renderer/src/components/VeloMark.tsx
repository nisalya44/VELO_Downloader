import { isIncognitoWindow } from '../lib/windowMode'

/**
 * VELO's logo as SVG shapes in a 20x20 box, so it can sit inside other SVGs (the menu button
 * morphs into it). Normal windows show the play mark; incognito windows show a burglar's mask.
 */
export function VeloMarkShapes() {
  if (isIncognitoWindow) {
    return (
      <>
        <rect width="20" height="20" rx="6" fill="var(--color-velo-accent)" />
        <path
          d="M3.2 8.4c0-1.1.9-1.9 2-1.9 1.7 0 3 .8 4.8.8s3.1-.8 4.8-.8c1.1 0 2 .8 2 1.9 0 2.5-1.6 4.4-3.8 4.4-1.4 0-2.2-.8-3-1.7-.8.9-1.6 1.7-3 1.7-2.2 0-3.8-1.9-3.8-4.4z"
          fill="#08070b"
        />
        <ellipse cx="6.9" cy="9.2" rx="1.45" ry="0.95" fill="var(--color-velo-accent)" />
        <ellipse cx="13.1" cy="9.2" rx="1.45" ry="0.95" fill="var(--color-velo-accent)" />
      </>
    )
  }
  return (
    <>
      <rect width="20" height="20" rx="6" fill="var(--color-velo-accent)" />
      <path d="M8 6.2v7.6a.6.6 0 0 0 .92.5l6-3.8a.6.6 0 0 0 0-1l-6-3.8A.6.6 0 0 0 8 6.2z" fill="#0a0a0f" />
    </>
  )
}

export function VeloMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <VeloMarkShapes />
    </svg>
  )
}
