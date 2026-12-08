#!/usr/bin/env node
/**
 * Downloads the tools VELO's extraction engine needs into resources/bin:
 *   - yt-dlp  (site extractors; updated often, re-run this script to update it)
 *   - ffmpeg  (merges video + audio, converts to MP3)
 *   - deno    (JavaScript runtime yt-dlp uses to unlock YouTube's streams)
 *
 * Usage:
 *   npm run fetch-binaries                 install anything that is missing
 *   npm run update-ytdlp                   re-download only yt-dlp (do this when a site stops working)
 *   node scripts/fetch-binaries.mjs --force --only=yt-dlp,ffmpeg --dir=some/folder
 *
 * Everything comes from the projects' official GitHub releases. No third-party mirrors.
 */
import { spawnSync } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const force = args.includes('--force')
const onlyArg = args.find((arg) => arg.startsWith('--only='))
const dirArg = args.find((arg) => arg.startsWith('--dir='))
const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',')) : null
const binDir = resolve(root, dirArg ? dirArg.slice('--dir='.length) : join('resources', 'bin'))

const platform = process.platform
const arch = process.arch
const exe = (name) => (platform === 'win32' ? `${name}.exe` : name)

const YTDLP = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download'
const FFMPEG = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download'
const DENO = 'https://github.com/denoland/deno/releases/latest/download'

/** Where each tool comes from on this platform. null means "install it another way". */
function plan() {
  const ytDlpAsset =
    platform === 'win32' ? 'yt-dlp.exe'
      : platform === 'darwin' ? 'yt-dlp_macos'
        : arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux'

  const denoAsset =
    platform === 'win32' ? 'deno-x86_64-pc-windows-msvc.zip'
      : platform === 'darwin' ? (arch === 'arm64' ? 'deno-aarch64-apple-darwin.zip' : 'deno-x86_64-apple-darwin.zip')
        : arch === 'arm64' ? 'deno-aarch64-unknown-linux-gnu.zip' : 'deno-x86_64-unknown-linux-gnu.zip'

  const ffmpegAsset =
    platform === 'win32' && arch === 'x64' ? { file: 'ffmpeg-master-latest-win64-gpl.zip', kind: 'zip' }
      : platform === 'linux' && arch === 'x64' ? { file: 'ffmpeg-master-latest-linux64-gpl.tar.xz', kind: 'tar.xz' }
        : platform === 'linux' && arch === 'arm64' ? { file: 'ffmpeg-master-latest-linuxarm64-gpl.tar.xz', kind: 'tar.xz' }
          : null

  return {
    'yt-dlp': { url: `${YTDLP}/${ytDlpAsset}`, kind: 'binary', output: exe('yt-dlp') },
    ffmpeg: ffmpegAsset
      ? { url: `${FFMPEG}/${ffmpegAsset.file}`, kind: ffmpegAsset.kind, inner: exe('ffmpeg'), output: exe('ffmpeg') }
      : null,
    deno: { url: `${DENO}/${denoAsset}`, kind: 'zip', inner: exe('deno'), output: exe('deno') }
  }
}

async function download(url, destination) {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}) for ${url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  await writeFile(destination, bytes)
  return bytes.byteLength
}

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { stdio: 'pipe', encoding: 'utf8' })
  if (result.error || result.status !== 0) {
    throw new Error(`${command} failed: ${result.error?.message ?? result.stderr}`.trim())
  }
}

/** Finds a file by name anywhere under a folder. */
async function findFile(folder, name) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const full = join(folder, entry.name)
    if (entry.isDirectory()) {
      const nested = await findFile(full, name)
      if (nested) return nested
    } else if (entry.name === name) {
      return full
    }
  }
  return null
}

async function install(name, spec, workDir) {
  const archive = join(workDir, `${name}-download`)
  process.stdout.write(`- ${name}: downloading... `)
  const bytes = await download(spec.url, archive)
  process.stdout.write(`${(bytes / 1048576).toFixed(1)} MB\n`)

  const target = join(binDir, spec.output)
  if (spec.kind === 'binary') {
    await copyFile(archive, target)
  } else {
    const extractTo = join(workDir, `${name}-extracted`)
    await mkdir(extractTo, { recursive: true })
    // Windows 10+ ships bsdtar, which also reads .zip files. Elsewhere unzip handles zips.
    if (spec.kind === 'zip') {
      if (platform === 'win32') run('tar', ['-xf', archive, '-C', extractTo])
      else run('unzip', ['-q', '-o', archive, '-d', extractTo])
    } else {
      run('tar', ['-xJf', archive, '-C', extractTo])
    }
    const found = await findFile(extractTo, spec.inner)
    if (!found) throw new Error(`${spec.inner} was not found inside the ${name} download.`)
    await copyFile(found, target)
  }
  if (platform !== 'win32') await chmod(target, 0o755)
  console.log(`  installed ${target}`)
}

async function main() {
  await mkdir(binDir, { recursive: true })
  const tools = plan()
  const workDir = await mkdtemp(join(tmpdir(), 'velo-binaries-'))
  let failed = false

  console.log(`Installing extraction tools into ${binDir}`)
  try {
    for (const [name, spec] of Object.entries(tools)) {
      if (only && !only.has(name)) continue
      if (spec === null) {
        console.log(`- ${name}: no automatic download for ${platform}/${arch}. Install it with your package manager (for example "brew install ${name}").`)
        continue
      }
      const target = join(binDir, spec.output)
      if (!force && existsSync(target) && (await stat(target)).size > 0) {
        console.log(`- ${name}: already installed (use --force to replace)`)
        continue
      }
      try {
        await install(name, spec, workDir)
      } catch (error) {
        failed = true
        console.error(`  ${name} failed: ${error instanceof Error ? error.message : error}`)
      }
    }
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }

  const ytDlp = join(binDir, exe('yt-dlp'))
  if (existsSync(ytDlp)) {
    const check = spawnSync(ytDlp, ['--version'], { encoding: 'utf8' })
    if (check.status === 0) console.log(`yt-dlp version ${check.stdout.trim()}`)
  }
  if (failed) {
    console.error('Some downloads failed. Check your internet connection and run the command again.')
    process.exitCode = 1
  } else {
    console.log('Done. Restart VELO (npm run dev) to use the new tools.')
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
