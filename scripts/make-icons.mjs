#!/usr/bin/env node
/**
 * Builds every VELO icon from ONE logo file.
 *   Put your logo at  build/logo.png  (square, transparent background, 1024x1024 recommended)
 *   Run:              npm run make-icons
 * Creates: build/icon.ico, build/icon.png, resources/icon.png,
 *          build/installerSidebar.bmp, build/installerHeader.bmp
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import pngToIco from 'png-to-ico'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const logoPath = join(root, 'build', 'logo.png')
const BG = { r: 12, g: 11, b: 26 } // #0C0B1A, VELO's window background

if (!existsSync(logoPath)) {
  console.error('Missing build/logo.png. Put your VELO logo there (square PNG, 1024x1024) and run again.')
  process.exit(1)
}

/** Crops the empty transparent margin so the logo fills the icon (ignores faint edge noise). */
async function cropToArtwork(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let minX = info.width, minY = info.height, maxX = -1, maxY = -1
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] > 40) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return readFile(file)
  const side = Math.max(maxX - minX + 1, maxY - minY + 1)
  const left = Math.max(0, Math.min(info.width - side, Math.round((minX + maxX + 1 - side) / 2)))
  const top = Math.max(0, Math.min(info.height - side, Math.round((minY + maxY + 1 - side) / 2)))
  return sharp(file).extract({ left, top, width: side, height: side }).png().toBuffer()
}

const logo = await cropToArtwork(logoPath)
const square = (size) =>
  sharp(logo).resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()

/** 24-bit BMP, the only image format NSIS installer screens accept. */
function toBmp(raw, width, height) {
  const rowSize = Math.ceil((width * 3) / 4) * 4
  const data = Buffer.alloc(rowSize * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 3
      const dst = (height - 1 - y) * rowSize + x * 3
      data[dst] = raw[src + 2]
      data[dst + 1] = raw[src + 1]
      data[dst + 2] = raw[src]
    }
  }
  const header = Buffer.alloc(54)
  header.write('BM', 0)
  header.writeUInt32LE(54 + data.length, 2)
  header.writeUInt32LE(54, 10)
  header.writeUInt32LE(40, 14)
  header.writeInt32LE(width, 18)
  header.writeInt32LE(height, 22)
  header.writeUInt16LE(1, 26)
  header.writeUInt16LE(24, 28)
  header.writeUInt32LE(data.length, 34)
  return Buffer.concat([header, data])
}

async function banner(width, height, logoSize, left, top) {
  const raw = await sharp({ create: { width, height, channels: 3, background: BG } })
    .composite([{ input: await square(logoSize), left, top }])
    .removeAlpha()
    .raw()
    .toBuffer()
  return toBmp(raw, width, height)
}

await mkdir(join(root, 'resources'), { recursive: true })
const png512 = await square(512)
await writeFile(join(root, 'build', 'icon.png'), png512)
await writeFile(join(root, 'resources', 'icon.png'), png512)
const sizes = [16, 24, 32, 48, 64, 128, 256]
const ico = await pngToIco(await Promise.all(sizes.map(square)))
await writeFile(join(root, 'build', 'icon.ico'), ico)
await writeFile(join(root, 'resources', 'icon.ico'), ico)
/** Uses the designed artwork in build/art when present, otherwise a simple logo banner. */
async function artBmp(file, width, height) {
  const raw = await sharp(file).resize(width, height).flatten({ background: BG }).removeAlpha().raw().toBuffer()
  return toBmp(raw, width, height)
}
const sidebarArt = join(root, 'build', 'art', 'sidebar.png')
const headerArt = join(root, 'build', 'art', 'header.png')
await writeFile(join(root, 'build', 'installerSidebar.bmp'), existsSync(sidebarArt) ? await artBmp(sidebarArt, 164, 314) : await banner(164, 314, 128, 18, 30))
await writeFile(join(root, 'build', 'installerHeader.bmp'), existsSync(headerArt) ? await artBmp(headerArt, 150, 57) : await banner(150, 57, 45, 98, 6))
console.log('VELO icons created from build/logo.png')
