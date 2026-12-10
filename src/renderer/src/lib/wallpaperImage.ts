const MAX_INPUT_BYTES = 30 * 1024 * 1024
const MAX_EDGE = 2560

/**
 * Reads an image the user picked and returns a JPEG data URL no larger than 2560 px on its
 * longest edge, so it fits comfortably in local storage.
 */
export async function prepareWallpaper(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file (JPG, PNG, WebP…).')
  if (file.size > MAX_INPUT_BYTES) throw new Error('That image is over 30 MB. Please choose a smaller one.')

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('VELO could not read that image.')
  })
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('VELO could not process that image.')
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()

  // Step the quality down until the result is a sensible size for storage.
  for (const quality of [0.86, 0.75, 0.62]) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality)
    if (dataUrl.length < 3_500_000 || quality === 0.62) return dataUrl
  }
  throw new Error('VELO could not process that image.')
}
