/** Display helpers for media metadata. Unknown values remain explicitly unknown. */

export function formatMediaDuration(seconds: number | null): string {
  if (
    seconds === null ||
    !Number.isFinite(seconds) ||
    seconds < 0
  ) {
    return 'Unknown'
  }

  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const remainingSeconds = total % 60

  const pad = (value: number): string =>
    String(value).padStart(2, '0')

  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(remainingSeconds)}`
  }

  return `${minutes}:${pad(remainingSeconds)}`
}

export function formatMediaResolution(
  kind: 'video' | 'audio' | 'unknown',
  width: number | null,
  height: number | null
): string | null {
  if (kind !== 'video') return null

  if (
    width === null ||
    height === null ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1
  ) {
    return 'Unknown'
  }

  return `${width} × ${height}`
}